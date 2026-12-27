import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as auth from "@repo/auth";
import { CryptoError } from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import { type Environment, NetworkError } from "../lib/api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import type { ConfigResult } from "../lib/config";
import { type ConsentAction, DesktopConsentError } from "../lib/desktop-consent";
import * as telemetry from "../lib/telemetry";
import { capturePrinter, plain } from "../lib/ui.capture";
import { type VaultInput, VaultItemNotFoundError, type VaultLink } from "../lib/vault-model";
import * as vaultStore from "../lib/vault-store";
import type { VaultRecord } from "../lib/vault-store";
import {
  readBoundedStdin,
  registerVaultCommands,
  renderVaultItem,
  renderVaultLinks,
  renderVaultList,
  toVaultFailure,
  toVaultSummary,
  type VaultDeps,
  type VaultStore,
  type VaultTerminal,
  VaultCancelledError,
  VaultExpiredError,
  vaultAdd,
  vaultDelete,
  vaultExpiry,
  vaultHealth,
  vaultLink,
  vaultLinks,
  vaultList,
  vaultReveal,
  vaultShow,
  vaultUnlink,
  vaultUpdate,
} from "./vault";

const SECRET = "synthetic-secret-do-not-print";

const environments: Environment[] = [
  { id: "env_dev", name: "development", projectId: "proj_1" },
  { id: "env_prod", name: "production", projectId: "proj_1" },
  { id: "env_other", name: "local", projectId: "proj_2" },
];

const PROJECT_NAMES: Record<string, string> = { proj_1: "Acme API", proj_2: "Acme\u001b[2K Web" };

const rootNames = ["DATABASE_URL", "STRIPE_SECRET_KEY"];
const folderNames: Record<string, string[]> = { payments: ["STRIPE_WEBHOOK_SECRET"] };

function itemId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** What the server answers to a write at a revision that is no longer current. */
function revisionConflict(): Error {
  return new ConvexError({ code: "INVALID_RESOURCE_STATE", message: SECRET });
}

const ITEM_CHANGED = {
  code: "item_changed",
  message: "Item changed elsewhere. Reload your vault and try again.",
} as const;

class FakeStore implements VaultStore {
  items = new Map<string, VaultRecord>();
  next = 1;

  seed(input: VaultInput, links: VaultLink[] = []): VaultRecord {
    const id = itemId(this.next++);
    const record = { ...input, id, revision: 1, updatedAt: 1_700_000_000_000, links };
    this.items.set(id, record);
    return record;
  }

  async listVaultItems() {
    return [...this.items.values()];
  }
  async getVaultItem(id: string) {
    const item = this.items.get(id);
    if (!item) throw new VaultItemNotFoundError();
    return structuredClone(item);
  }
  async createVaultItem(input: VaultInput) {
    return this.seed(input);
  }
  async updateVaultItem(item: VaultRecord) {
    const current = this.items.get(item.id);
    if (!current || current.revision !== item.revision) throw revisionConflict();
    const updated = { ...item, revision: item.revision + 1, updatedAt: item.updatedAt + 1 };
    this.items.set(item.id, updated);
    return updated;
  }
  async removeVaultItem(item: VaultRecord) {
    if (this.items.get(item.id)?.revision !== item.revision) throw revisionConflict();
    this.items.delete(item.id);
  }
}

interface FakeTerminal extends VaultTerminal {
  answers: (string | boolean | undefined)[];
  prompts: string[];
  revealed: string[];
  stdin: string;
}

function createTerminal(overrides: Partial<FakeTerminal> = {}): FakeTerminal {
  const terminal: FakeTerminal = {
    interactive: true,
    stdinIsTTY: true,
    stdoutIsTTY: true,
    stdoutIsPipe: false,
    answers: [],
    prompts: [],
    revealed: [],
    stdin: "",
    readStdin: async () => terminal.stdin,
    confirm: async (message) => {
      terminal.prompts.push(message);
      return terminal.answers.shift() as boolean;
    },
    select: async (message) => {
      terminal.prompts.push(message);
      return terminal.answers.shift() as string;
    },
    text: async (message) => {
      terminal.prompts.push(message);
      return terminal.answers.shift() as string | undefined;
    },
    secret: async (message) => {
      terminal.prompts.push(`secret:${message}`);
      return terminal.answers.shift() as string | undefined;
    },
    note: () => {},
    reveal: (value) => {
      terminal.revealed.push(value);
    },
    ...overrides,
  };
  return terminal;
}

let store: FakeStore;
let terminal: FakeTerminal;
let config: ConfigResult | null;
let logSpy: ReturnType<typeof spyOn>;
let errorSpy: ReturnType<typeof spyOn>;
let stderrSpy: ReturnType<typeof spyOn>;

function deps(overrides: Partial<VaultDeps> = {}): VaultDeps {
  return {
    store: async () => store,
    api: () => ({
      getProject: async (projectId: string) => ({
        id: projectId,
        name: PROJECT_NAMES[projectId] ?? projectId,
        slug: projectId,
        encryptedProjectKey: "wrapped",
        keyVersion: 1,
        isArchived: false,
        ownerId: "user_1",
        ownerPublicKey: "public",
      }),
      getProjectEnvironments: async (projectId: string) =>
        environments.filter((env) => env.projectId === projectId),
      listSecretNames: async ({ folderName }) => {
        if (folderName && !folderNames[folderName]) {
          throw new ConvexError(JSON.stringify({ code: "FOLDER_NOT_FOUND", message: "nope" }));
        }
        const names = folderName ? folderNames[folderName]! : rootNames;
        return {
          secrets: names.map((key) => ({
            key,
            scope: "server" as const,
            valueType: "string" as const,
          })),
          count: names.length,
        };
      },
    }),
    hasSession: async () => true,
    resolveProjectId: async (project) => project ?? "proj_1",
    findConfig: async () => config,
    terminal,
    readTicket: async () => {
      throw new Error("the ticket was read");
    },
    requestConsent: async () => {
      throw new Error("consent was asked");
    },
    env: {},
    ...overrides,
  };
}

function output(): string {
  return [...logSpy.mock.calls, ...errorSpy.mock.calls, ...stderrSpy.mock.calls]
    .map((args: unknown[]) => args.join(" "))
    .join("\n");
}

function jsonOutput(): unknown {
  return JSON.parse(logSpy.mock.calls.map((args: unknown[]) => args.join(" ")).join("\n"));
}

async function failure(promise: Promise<unknown>): Promise<ReturnType<typeof toVaultFailure>> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!err) throw new Error("expected the command to fail");
  return toVaultFailure(err);
}

const login: VaultInput = {
  kind: "login",
  name: "Stripe sandbox",
  fields: { username: "alice", password: SECRET },
};
const apiKey: VaultInput = { kind: "api", name: "Stripe key", fields: { value: SECRET } };

const devLink: VaultLink = {
  projectId: "proj_1",
  environmentId: "env_dev",
  environment: "development",
  as: "STRIPE_TEST_KEY",
  field: "value",
  override: false,
};

beforeEach(() => {
  store = new FakeStore();
  terminal = createTerminal();
  config = null;
  logSpy = spyOn(console, "log").mockImplementation(() => {});
  errorSpy = spyOn(console, "error").mockImplementation(() => {});
  stderrSpy = spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(() => {
  logSpy.mockRestore();
  errorSpy.mockRestore();
  stderrSpy.mockRestore();
});

describe("vault list", () => {
  test("prints the exact metadata array and no values", async () => {
    store.seed(login, [devLink]);
    store.seed(apiKey);

    await vaultList({ json: true }, deps());

    expect(jsonOutput()).toEqual([
      {
        id: itemId(1),
        name: "Stripe sandbox",
        kind: "login",
        revision: 1,
        updatedAt: 1_700_000_000_000,
        linkCount: 1,
      },
      {
        id: itemId(2),
        name: "Stripe key",
        kind: "api",
        revision: 1,
        updatedAt: 1_700_000_000_000,
        linkCount: 0,
      },
    ]);
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain("alice");
  });

  test("prints an empty array for an empty vault", async () => {
    await vaultList({ json: true }, deps());
    expect(jsonOutput()).toEqual([]);
  });

  test("requires a session", async () => {
    const err = await failure(vaultList({}, deps({ hasSession: async () => false })));
    expect(err.code).toBe("not_logged_in");
  });

  test("does not use a locally cached login in place of machine credentials", async () => {
    for (const name of ["RELIC_API_KEY", "RELIC_SERVICE_TOKEN"]) {
      const err = await failure(vaultList({}, deps({ env: { [name]: "fixture" } })));
      expect(err.code).toBe("invalid_option");
    }
  });

  test("unexpected errors cannot print submitted content", () => {
    expect(toVaultFailure(new Error(SECRET)).message).not.toContain(SECRET);
  });
});

describe("vault add", () => {
  test("reads one validated JSON item from stdin", async () => {
    terminal = createTerminal({ stdinIsTTY: false, interactive: false });
    terminal.stdin = JSON.stringify(apiKey);

    await vaultAdd({ stdin: true, json: true }, deps());

    expect([...store.items.values()][0]).toMatchObject(apiKey);
    expect(jsonOutput()).toEqual({
      id: itemId(1),
      name: "Stripe key",
      kind: "api",
      revision: 1,
      updatedAt: 1_700_000_000_000,
      linkCount: 0,
    });
    expect(output()).not.toContain(SECRET);
  });

  test("rejects invalid stdin without echoing it and stores nothing", async () => {
    terminal = createTerminal({ stdinIsTTY: false, interactive: false });
    terminal.stdin = `{"kind":"api","name":"x","fields":{"value":"${SECRET}","extra":"${SECRET}"}}`;

    const err = await failure(vaultAdd({ stdin: true }, deps()));
    expect(err.code).toBe("invalid_option");
    expect(err.message).not.toContain(SECRET);
    expect(store.items.size).toBe(0);
  });

  test("refuses --stdin from a terminal and mismatched --kind", async () => {
    expect((await failure(vaultAdd({ stdin: true }, deps()))).message).toContain("piped");

    terminal = createTerminal({ stdinIsTTY: false });
    terminal.stdin = JSON.stringify(apiKey);
    expect((await failure(vaultAdd({ stdin: true, kind: "login" }, deps()))).message).toContain(
      "--kind",
    );
  });

  test("prompts with masked input for secret fields", async () => {
    terminal.answers = ["login", "Admin", "alice", SECRET, undefined];

    await vaultAdd({}, deps());

    expect(terminal.prompts).toEqual([
      "Kind",
      "Name",
      "Username",
      "secret:Password",
      "URL (optional)",
    ]);
    expect([...store.items.values()][0]).toMatchObject({
      kind: "login",
      name: "Admin",
      fields: { username: "alice", password: SECRET },
    });
    expect(output()).not.toContain(SECRET);
  });

  test("generates a password instead of prompting for it", async () => {
    terminal.answers = ["Admin", "alice", undefined];

    await vaultAdd({ kind: "login", generate: true, length: "40" }, deps());

    expect(terminal.prompts).not.toContain("secret:Password");
    const password = [...store.items.values()][0]!.fields.password!;
    expect(password).toHaveLength(40);
    expect(output()).not.toContain(password);
  });

  test("rejects --generate for kinds without a generated field or with a provided value", async () => {
    expect((await failure(vaultAdd({ kind: "api", generate: true }, deps()))).message).toContain(
      "not supported",
    );

    terminal = createTerminal({ stdinIsTTY: false });
    terminal.stdin = JSON.stringify(login);
    expect((await failure(vaultAdd({ stdin: true, generate: true }, deps()))).message).toContain(
      "conflicts",
    );
  });

  test.each([
    ["login", { username: "alice" }, "password"],
    ["secret", {}, "value"],
    ["database", { host: "db" }, "password"],
  ] as const)("--stdin --generate fills in the %s item's field", async (kind, fields, field) => {
    terminal = createTerminal({ stdinIsTTY: false, interactive: false });
    terminal.stdin = JSON.stringify({ kind, name: "x", fields });

    await vaultAdd({ stdin: true, generate: true, length: "40", json: true }, deps());

    const stored = store.items.get(itemId(1))!;
    expect(stored.fields).toEqual({ ...fields, [field]: expect.any(String) });
    expect(stored.fields[field]).toHaveLength(40);
    expect(output()).not.toContain(stored.fields[field]!);
  });

  test("--stdin --generate still validates the other fields", async () => {
    terminal = createTerminal({ stdinIsTTY: false });
    for (const [fields, message] of [
      [{}, "`username` is required"],
      [{ username: "alice", [SECRET]: SECRET }, "unsupported properties"],
      [{ username: "alice", password: null }, "conflicts"],
    ] as const) {
      terminal.stdin = JSON.stringify({ kind: "login", name: "x", fields });
      const err = await failure(vaultAdd({ stdin: true, generate: true }, deps()));
      expect(err.code).toBe("invalid_option");
      expect(err.message).toContain(message);
      expect(err.message).not.toContain(SECRET);
    }
    expect(store.items.size).toBe(0);
  });

  test("needs --stdin for multiline kinds and non-interactive shells", async () => {
    expect((await failure(vaultAdd({ kind: "ssh" }, deps()))).message).toContain("--stdin");
    terminal = createTerminal({ interactive: false });
    expect((await failure(vaultAdd({}, deps()))).message).toContain("--stdin");
  });
});

describe("vault update", () => {
  test("keeps the reference and links when values change", async () => {
    const item = store.seed(apiKey, [devLink]);
    terminal = createTerminal({ stdinIsTTY: false, interactive: false });
    terminal.stdin = JSON.stringify({
      ...apiKey,
      fields: { value: "rotated", url: "https://x.test" },
    });

    await vaultUpdate(item.id, { stdin: true }, deps());

    const updated = store.items.get(item.id)!;
    expect(updated).toMatchObject({ id: item.id, revision: 2, links: [devLink] });
    expect(updated.fields).toEqual({ value: "rotated", url: "https://x.test" });
    expect(store.items.size).toBe(1);
  });

  test("interactive update keeps fields left empty", async () => {
    const item = store.seed(login);
    terminal.answers = [undefined, "bob", undefined, undefined];

    await vaultUpdate(item.id, {}, deps());

    expect(store.items.get(item.id)!.fields).toEqual({ username: "bob", password: SECRET });
  });

  test("rejects kind changes and removing linked fields", async () => {
    const item = store.seed(apiKey, [devLink]);
    terminal = createTerminal({ stdinIsTTY: false });

    terminal.stdin = JSON.stringify({ kind: "secret", name: "x", fields: { value: "v" } });
    expect((await failure(vaultUpdate(item.id, { stdin: true }, deps()))).message).toContain(
      "kind",
    );

    const linked = store.seed({ kind: "api", name: "y", fields: { value: "v", url: "u" } }, [
      { ...devLink, field: "url" },
    ]);
    terminal.stdin = JSON.stringify({ kind: "api", name: "y", fields: { value: "v" } });
    expect((await failure(vaultUpdate(linked.id, { stdin: true }, deps()))).message).toContain(
      "unlink",
    );
    expect(store.items.get(linked.id)!.revision).toBe(1);
  });
});

describe("vault update --stdin --generate", () => {
  test.each([
    [login, { username: "alice" }, "password"],
    [{ kind: "secret", name: "Token", fields: { value: SECRET } }, {}, "value"],
  ] as [VaultInput, Record<string, string>, string][])(
    "fills in the generated field of %o",
    async (input, fields, field) => {
      const item = store.seed(input);
      terminal = createTerminal({ stdinIsTTY: false, interactive: false });
      terminal.stdin = JSON.stringify({ ...input, fields });

      await vaultUpdate(item.id, { stdin: true, generate: true }, deps());

      const stored = store.items.get(item.id)!;
      expect(stored.revision).toBe(2);
      expect(stored.fields[field]).toHaveLength(32);
      expect(stored.fields[field]).not.toBe(SECRET);

      terminal.stdin = JSON.stringify(input);
      const err = await failure(vaultUpdate(item.id, { stdin: true, generate: true }, deps()));
      expect(err).toMatchObject({ code: "invalid_option" });
      expect(err.message).toContain("conflicts");
      expect(store.items.get(item.id)!.revision).toBe(2);
    },
  );
});

describe("vault update --stdin --merge", () => {
  const full: VaultInput = {
    kind: "login",
    name: "Admin",
    fields: {
      username: "alice",
      password: SECRET,
      url: "https://admin.internal.test",
      expires_at: "2027-01-01T00:00:00Z",
    },
  };
  let notes: string[];

  beforeEach(() => {
    notes = [];
    terminal = createTerminal({
      stdinIsTTY: false,
      interactive: false,
      note: (message) => notes.push(message),
    });
  });

  function merge(id: string, document: unknown, options: object = {}) {
    terminal.stdin = JSON.stringify(document);
    return vaultUpdate(id, { stdin: true, merge: true, json: true, ...options }, deps());
  }

  test("renames an item without touching its fields", async () => {
    const item = store.seed(full, [{ ...devLink, field: "password" }]);
    await merge(item.id, { name: "Renamed" });
    expect(store.items.get(item.id)).toMatchObject({ name: "Renamed", links: item.links });
    expect(store.items.get(item.id)!.fields).toEqual(full.fields);
    expect(jsonOutput()).toEqual({
      id: itemId(1),
      name: "Renamed",
      kind: "login",
      revision: 2,
      updatedAt: 1_700_000_000_001,
      linkCount: 1,
    });
  });

  test("sets one field and removes another, without a note about the expiry", async () => {
    const item = store.seed(full);
    await merge(item.id, { fields: { password: "rotated", expires_at: null } }, { json: false });
    expect(store.items.get(item.id)!.fields).toEqual({
      username: "alice",
      password: "rotated",
      url: "https://admin.internal.test",
    });
    expect(notes).toEqual([]);
    expect(output()).toContain(`Updated "Admin" (${itemId(1)})`);
    expect(output()).not.toContain("rotated");
  });

  test("writes nothing when nothing changes", async () => {
    const item = store.seed(full);
    for (const document of [
      {},
      { name: "Admin", fields: { username: "alice", url: full.fields.url } },
    ]) {
      logSpy.mockClear();
      await merge(item.id, document);
      expect(jsonOutput()).toEqual({ ...toVaultSummary(item) });
    }
    await merge(item.id, {}, { json: false });
    expect(output()).toContain("No changes");
    expect(store.items.get(item.id)!.revision).toBe(1);
  });

  test("refuses invalid documents and results, without a value in the message", async () => {
    const item = store.seed(full, [{ ...devLink, field: "url" }]);
    for (const [document, message] of [
      [{ fields: { password: null } }, "`password` is required"],
      [{ fields: { url: null, password: SECRET } }, "Linked fields cannot be removed: `url`"],
      [{ kind: "login", name: SECRET }, "unsupported properties"],
      [{ [SECRET]: SECRET }, "unsupported properties"],
      [{ fields: { [SECRET]: SECRET } }, "unsupported properties"],
      [{ fields: { body: null } }, "unsupported properties"],
      [{ fields: { password: [SECRET] } }, "`password` must be a string or null"],
      [{ fields: { password: `${SECRET}\n` } }, "single line"],
      [{ fields: { expires_at: SECRET } }, "`expires_at`"],
    ] as const) {
      const err = await failure(merge(item.id, document));
      expect(err.code).toBe("invalid_option");
      expect(err.message).toContain(message);
      expect(err.message).not.toContain(SECRET);
    }
    expect(store.items.get(item.id)!.revision).toBe(1);
    expect(output()).toBe("");
  });

  test("needs --stdin and piped input", async () => {
    const item = store.seed(full);
    expect(await failure(vaultUpdate(item.id, { merge: true }, deps()))).toEqual({
      code: "invalid_option",
      message: "--merge needs --stdin.",
    });
    terminal = createTerminal();
    expect((await failure(merge(item.id, {}))).message).toContain('piped JSON: {"name", "fields"}');
  });

  test("--generate sets a new value unless the document names the field", async () => {
    const item = store.seed(full);
    await merge(item.id, { name: "Renamed" }, { generate: true, length: "24" });
    const stored = store.items.get(item.id)!;
    expect(stored).toMatchObject({ name: "Renamed", revision: 2 });
    expect(stored.fields).toEqual({ ...full.fields, password: expect.any(String) });
    expect(stored.fields.password).toHaveLength(24);
    expect(output()).not.toContain(stored.fields.password!);

    for (const password of [SECRET, null]) {
      const err = await failure(merge(item.id, { fields: { password } }, { generate: true }));
      expect(err).toEqual({
        code: "invalid_option",
        message: "--generate conflicts with the provided `password` field.",
      });
    }
    expect(store.items.get(item.id)!.revision).toBe(2);
  });
});

describe("vault update --if-revision", () => {
  test("writes at the given revision and refuses any other, for every form", async () => {
    const item = store.seed(login);
    terminal.answers = ["Prompted", undefined, undefined, undefined];
    await vaultUpdate(item.id, { ifRevision: "1" }, deps());
    expect(store.items.get(item.id)).toMatchObject({ name: "Prompted", revision: 2 });

    for (const [options, stdin] of [
      [{}, ""],
      [{ stdin: true }, JSON.stringify(login)],
      [{ stdin: true, merge: true }, `{"name":"Merged"}`],
    ] as const) {
      terminal = createTerminal({ stdinIsTTY: !("stdin" in options), stdin });
      expect(await failure(vaultUpdate(item.id, { ...options, ifRevision: "1" }, deps()))).toEqual(
        ITEM_CHANGED,
      );
      expect(terminal.prompts).toEqual([]);
      expect(store.items.get(item.id)!.revision).toBe(2);
    }

    await vaultUpdate(item.id, { stdin: true, merge: true, ifRevision: "2" }, deps());
    expect(store.items.get(item.id)).toMatchObject({ name: "Merged", revision: 3 });
    terminal.stdin = JSON.stringify(login);
    await vaultUpdate(item.id, { stdin: true, ifRevision: "3" }, deps());
    expect(store.items.get(item.id)).toMatchObject({ name: login.name, revision: 4 });
  });

  test("accepts only a whole number of 1 or more", async () => {
    const item = store.seed(login);
    for (const ifRevision of ["0", "-1", "1.5", "1e3", "", "x", "9".repeat(20)]) {
      expect(await failure(vaultUpdate(item.id, { ifRevision }, deps()))).toEqual({
        code: "invalid_option",
        message: "--if-revision must be a whole number of 1 or more.",
      });
    }
  });
});

describe("vault delete", () => {
  test("--json prints the ID and never asks", async () => {
    const item = store.seed(login, [devLink]);
    const locked = deps({
      hasSession: async () => {
        throw new Error("the session was read");
      },
    });
    expect(await failure(vaultDelete(item.id, { json: true }, locked))).toEqual({
      code: "invalid_option",
      message:
        "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).",
    });
    expect(store.items.size).toBe(1);

    await vaultDelete(item.id, { yes: true, json: true }, deps());
    expect(jsonOutput()).toEqual({ id: itemId(1), deleted: true });
    expect(terminal.prompts).toEqual([]);
    expect(store.items.size).toBe(0);

    expect(await failure(vaultDelete(item.id, { yes: true, json: true }, deps()))).toEqual({
      code: "item_not_found",
      message: "Vault item not found.",
    });
  });

  test("asks before deleting and stops when declined", async () => {
    const item = store.seed(login, [devLink]);
    terminal.answers = [false];

    const err = await vaultDelete(item.id, {}, deps()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultCancelledError);
    expect(terminal.prompts[0]).toContain("1 link");
    expect(store.items.has(item.id)).toBe(true);

    terminal.answers = [true];
    await vaultDelete(item.id, {}, deps());
    expect(store.items.has(item.id)).toBe(false);
  });

  test("requires --yes in non-interactive shells", async () => {
    const item = store.seed(login);
    terminal = createTerminal({ interactive: false });
    expect((await failure(vaultDelete(item.id, {}, deps()))).message).toContain("--yes");
    await vaultDelete(item.id, { yes: true }, deps());
    expect(store.items.size).toBe(0);
  });
});

describe("vault output", () => {
  function printed(render: (to: ReturnType<typeof capturePrinter>["to"]) => void): string[] {
    const { lines, to } = capturePrinter();
    render(to);
    return lines;
  }

  test("lists items in a table with whole IDs, without empty columns", () => {
    const items = [
      toVaultSummary(store.seed(login, [devLink])),
      toVaultSummary(store.seed(apiKey)),
    ];
    expect(printed((to) => renderVaultList(items, to))).toEqual([
      "NAME            KIND   LINKS  ID",
      `Stripe sandbox  login      1  ${itemId(1)}`,
      `Stripe key      api           ${itemId(2)}`,
    ]);
    expect(
      printed((to) =>
        renderVaultList(
          [{ ...items[1]!, expiresAt: "2027-01-01T00:00:00.000Z", certificateUnreadable: true }],
          to,
        ),
      ),
    ).toEqual([
      `NAME        KIND  EXPIRES                   ${"ID".padEnd(36)}  NOTE`,
      `Stripe key  api   2027-01-01T00:00:00.000Z  ${itemId(2)}  check certificate`,
    ]);
    expect(printed((to) => renderVaultList([], to))).toEqual([
      expect.stringMatching(/^\S No vault items\. Add one with relic vault add\.$/),
    ]);
  });

  test("shows an item and its links by name, never by value", () => {
    const text = printed((to) => renderVaultItem(store.seed(login, [devLink]), to));
    expect(text).toContain(`ID        ${itemId(1)}`);
    expect(text).toContain("Fields    username, password");
    expect(text.at(-2)).toMatch(/^LINKED AS\s+FIELD\s+TARGET\s+PROJECT$/);
    expect(text.at(-1)).toContain(devLink.as);
    expect(text.at(-1)).toContain(devLink.projectId);
    expect(text.join("\n")).not.toContain(SECRET);
    expect(text.join("\n")).not.toContain("alice");
  });

  test("lists links with the item they come from and marks an override", () => {
    const link = { ...devLink, override: true };
    const item = store.seed(login, [link]);
    const lines = printed((to) => renderVaultLinks([{ item, link }], true, to));
    expect(lines[0]).toMatch(/^LINKED AS\s+ITEM\s+FIELD\s+TARGET\s+PROJECT\s+NOTE$/);
    expect(lines[1]).toMatch(/Stripe sandbox\s.*\soverride$/);
    expect(lines.join("\n")).not.toContain(SECRET);
    expect(printed((to) => renderVaultLinks([], true, to))).toEqual([
      expect.stringMatching(/^\S No links\. /),
    ]);
  });
});

describe("vault show and reveal", () => {
  test("show prints field names and links but never values", async () => {
    const item = store.seed(login, [devLink]);
    await vaultShow(item.id, { json: true }, deps());
    expect(jsonOutput()).toMatchObject({
      id: item.id,
      fields: ["username", "password"],
      links: [devLink],
    });
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain("alice");
  });

  test("reveal prints one field only after confirmation", async () => {
    const item = store.seed(login);
    terminal.answers = [true];

    await vaultReveal(item.id, "password", deps());

    expect(terminal.revealed).toEqual([SECRET]);
    expect(output()).not.toContain(SECRET);
  });

  test("reveal is refused without a person at a terminal, in CI, or when declined", async () => {
    const item = store.seed(login);

    terminal = createTerminal({ interactive: false });
    expect((await failure(vaultReveal(item.id, "password", deps()))).message).toContain(
      "interactive",
    );

    for (const name of ["CI", "GITHUB_ACTIONS", "JENKINS_URL"]) {
      terminal = createTerminal();
      expect(
        (await failure(vaultReveal(item.id, "password", deps({ env: { [name]: "true" } }))))
          .message,
      ).toContain("CI");
      expect(terminal.prompts).toEqual([]);
    }

    terminal = createTerminal();
    terminal.answers = [false];
    expect(await vaultReveal(item.id, "password", deps()).catch((e: unknown) => e)).toBeInstanceOf(
      VaultCancelledError,
    );
    expect(terminal.revealed).toEqual([]);
  });

  test("the questions of reveal and delete cannot carry control characters", async () => {
    const item = store.seed({ ...login, name: "Git\u001b[2K\u202ehub" });
    terminal.answers = [false, false];
    await vaultReveal(item.id, "password", deps()).catch(() => undefined);
    await vaultDelete(item.id, {}, deps()).catch(() => undefined);
    expect(terminal.prompts).toEqual([
      'Print the password of "Git?[2K?hub"?',
      'Delete "Git?[2K?hub"? This cannot be undone.',
    ]);
    expect(terminal.revealed).toEqual([]);
  });

  test("reveal rejects missing and malformed field names", async () => {
    const item = store.seed(login);
    expect((await failure(vaultReveal(item.id, "url", deps()))).message).toContain("no `url`");
    const err = await failure(vaultReveal(item.id, SECRET.toUpperCase(), deps()));
    expect(err.message).toBe("Unknown field.");
  });
});

describe("vault reveal --desktop", () => {
  const TICKET = "fedcba9876543210".repeat(4);
  const DESKTOP = { desktop: true, stdin: true, json: true };
  let calls: string[];
  let asked: [ConsentAction, string][];

  beforeEach(() => {
    calls = [];
    asked = [];
    terminal = createTerminal({ interactive: false, stdinIsTTY: false, stdoutIsPipe: true });
  });

  function desktopDeps(overrides: Partial<VaultDeps> = {}): VaultDeps {
    return deps({
      readTicket: async () => {
        calls.push("ticket");
        return TICKET;
      },
      hasSession: async () => {
        calls.push("session");
        return true;
      },
      store: async () => {
        calls.push("store");
        return store;
      },
      requestConsent: async (action, ticket) => {
        calls.push("consent");
        asked.push([action, ticket]);
      },
      ...overrides,
    });
  }

  test("prints the value in one document after the app approved exactly this action", async () => {
    const item = { ...store.seed(login), revision: 3 };
    store.items.set(item.id, item);

    await vaultReveal(item.id, "password", desktopDeps(), DESKTOP);

    expect(calls).toEqual(["ticket", "session", "store", "consent"]);
    expect(asked).toEqual([
      [{ kind: "vault.reveal", itemId: item.id, field: "password", revision: 3 }, TICKET],
    ]);
    expect(Object.keys(asked[0]![0])).toEqual(["kind", "itemId", "field", "revision"]);
    expect(terminal.revealed).toHaveLength(1);
    expect(JSON.parse(terminal.revealed[0]!)).toEqual({
      id: item.id,
      field: "password",
      revision: 3,
      value: SECRET,
    });
    expect(terminal.prompts).toEqual([]);
    expect(output()).toBe("");
  });

  test.each([
    "ticket_rejected",
    "review_changed",
    "desktop_unavailable",
    "desktop_unsupported",
    "approval_busy",
    "approval_failed",
  ] as const)("a refusal with %s passes through without the value", async (code) => {
    const item = store.seed(login);
    const refusal = new DesktopConsentError(`Refused: ${code}`, code);
    const requestConsent = async () => {
      throw refusal;
    };

    const err = await failure(
      vaultReveal(item.id, "password", desktopDeps({ requestConsent }), DESKTOP),
    );

    expect(err).toEqual({ code, message: `Refused: ${code}` });
    expect(terminal.revealed).toEqual([]);
    expect(terminal.prompts).toEqual([]);
    expect(output()).toBe("");
  });

  test("refuses a stdout that is not a pipe before it reads the ticket or the item", async () => {
    const item = store.seed(login);
    terminal = createTerminal({ stdoutIsPipe: false });
    expect(await failure(vaultReveal(item.id, "password", desktopDeps(), DESKTOP))).toEqual({
      code: "invalid_option",
      message: "--desktop writes the value only to a pipe or a socket.",
    });
    expect(calls).toEqual([]);
    expect(terminal.revealed).toEqual([]);
  });

  test.each([
    [{ desktop: true, json: true }, "approval_required"],
    [{ desktop: true, stdin: true }, "invalid_option"],
    [{ json: true }, "invalid_option"],
    [{ stdin: true }, "invalid_option"],
  ] as const)("refuses the flags %o with %s", async (options, code) => {
    const item = store.seed(login);
    const err = await failure(vaultReveal(item.id, "password", desktopDeps(), options));
    expect(err.code).toBe(code);
    expect(calls).toEqual([]);
    expect(terminal.revealed).toEqual([]);
  });

  test.each(["CI", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"])(
    "is refused with %s before the ticket is read",
    async (name) => {
      const item = store.seed(login);
      const env = { [name]: "fixture" };
      const err = await failure(vaultReveal(item.id, "password", desktopDeps({ env }), DESKTOP));
      expect(err.code).toBe("invalid_option");
      expect(calls).toEqual([]);
    },
  );

  test("does not ask for a field that the item does not have, or without a session", async () => {
    const item = store.seed(login);
    const missing = await failure(vaultReveal(item.id, "url", desktopDeps(), DESKTOP));
    expect(missing.code).toBe("invalid_option");
    expect(missing.message).toContain("no `url`");
    expect(missing.message).not.toContain(SECRET);

    calls = [];
    const hasSession = async () => false;
    const loggedOut = await failure(
      vaultReveal(item.id, "password", desktopDeps({ hasSession }), DESKTOP),
    );
    expect(loggedOut.code).toBe("not_logged_in");
    expect(calls).toEqual(["ticket"]);
    expect(asked).toEqual([]);
    expect(terminal.revealed).toEqual([]);
  });
});

describe("a vault item ID", () => {
  const target = { as: "X", environment: "development" };
  const commands: [string, (id: string, d: VaultDeps) => Promise<void>][] = [
    ["show", (id, d) => vaultShow(id, { json: true }, d)],
    ["update", (id, d) => vaultUpdate(id, { stdin: true, json: true }, d)],
    ["delete", (id, d) => vaultDelete(id, { yes: true, json: true }, d)],
    ["reveal", (id, d) => vaultReveal(id, "password", d)],
    ["link", (id, d) => vaultLink(id, { ...target, field: "value" }, d)],
    [
      "link --review",
      (id, d) => vaultLink(id, { ...target, field: "value", review: true, json: true }, d),
    ],
    ["unlink", (id, d) => vaultUnlink(id, { ...target, json: true }, d)],
    ["links", (id, d) => vaultLinks(id, { json: true }, d)],
    ["expiry", (id, d) => vaultExpiry(id, { clear: true, json: true }, d)],
  ];

  test.each(commands)("%s refuses anything else before any request", async (_, run) => {
    const unreachable = async () => {
      throw new Error("a request was made");
    };
    const offline = deps({
      hasSession: unreachable,
      store: unreachable,
      resolveProjectId: unreachable,
    });
    const id = itemId(1);
    for (const bad of [
      "",
      "--yes",
      "../x",
      "Stripe",
      SECRET,
      id.replace("-4", "-1"),
      `${id}\n`,
      "3F0D6C1E-8A52-4B7E-9C1D-2F6A7B8C9D0E",
    ]) {
      expect(await failure(run(bad, offline))).toEqual({
        code: "invalid_option",
        message: "Not a vault item ID. Run `relic vault list` to see the IDs.",
      });
    }
  });
});

describe("an item that changes between the read and the write", () => {
  test.each([
    ["update", (id, d) => vaultUpdate(id, { stdin: true, merge: true, json: true }, d)],
    ["delete", (id, d) => vaultDelete(id, { yes: true, json: true }, d)],
    ["expiry", (id, d) => vaultExpiry(id, { at: "2027-01-31T00:00:00Z", json: true }, d)],
    [
      "unlink",
      (id, d) => vaultUnlink(id, { as: devLink.as, environment: "development", json: true }, d),
    ],
  ] as [string, (id: string, d: VaultDeps) => Promise<void>][])(
    "%s fails with item_changed and keeps the other change",
    async (_, run) => {
      const item = store.seed(apiKey, [devLink]);
      const changed = { ...item, revision: 2 };
      const read = store.getVaultItem.bind(store);
      store.getVaultItem = async (id) => {
        const current = await read(id);
        store.items.set(id, changed);
        return current;
      };
      terminal = createTerminal({ stdinIsTTY: false, stdin: `{"name":"Renamed"}` });

      expect(await failure(run(item.id, deps()))).toEqual(ITEM_CHANGED);
      expect(store.items.get(item.id)).toEqual(changed);
      expect(output()).toBe("");
    },
  );
});

describe("vault link", () => {
  const base = { as: "STRIPE_TEST_KEY", field: "value", environment: "development" };

  beforeEach(() => {
    terminal = createTerminal({
      confirm: async (message) => {
        terminal.prompts.push(message);
        return true;
      },
    });
  });

  test("verifies the environment and stores a development link", async () => {
    const item = store.seed(apiKey);

    await vaultLink(item.id, base, deps());

    expect(store.items.get(item.id)!.links).toEqual([devLink]);
    expect(output()).toContain(`to ${devLink.as} in "development"`);
    expect(output()).not.toContain(SECRET);
  });

  test("links to folders and requires the folder to exist", async () => {
    const item = store.seed(apiKey);
    await vaultLink(item.id, { ...base, folder: "payments" }, deps());
    expect(store.items.get(item.id)!.links[0]!.folder).toBe("payments");

    const err = await failure(vaultLink(item.id, { ...base, folder: "cache" }, deps()));
    expect(err.code).toBe("folder_not_found");
  });

  test("refuses non-development and unknown environments", async () => {
    const item = store.seed(apiKey);
    expect(
      (await failure(vaultLink(item.id, { ...base, environment: "production" }, deps()))).code,
    ).toBe("invalid_option");
    const missing = await failure(vaultLink(item.id, { ...base, environment: "local" }, deps()));
    expect(missing.code).toBe("environment_not_found");
    expect(store.items.get(item.id)!.links).toEqual([]);
  });

  test("prevents accidental shadowing and requires --override to name an existing key", async () => {
    const item = store.seed(apiKey);

    const shadow = await failure(vaultLink(item.id, { ...base, as: "STRIPE_SECRET_KEY" }, deps()));
    expect(shadow.message).toContain("--override");

    const noTarget = await failure(vaultLink(item.id, { ...base, override: true }, deps()));
    expect(noTarget.message).toContain("no STRIPE_TEST_KEY");

    await vaultLink(item.id, { ...base, as: "STRIPE_SECRET_KEY", override: true }, deps());
    expect(store.items.get(item.id)!.links[0]).toMatchObject({
      as: "STRIPE_SECRET_KEY",
      override: true,
    });
  });

  test("prevents duplicate destinations across items", async () => {
    store.seed(apiKey, [devLink]);
    const other = store.seed({ kind: "secret", name: "other", fields: { value: "v" } });

    const err = await failure(vaultLink(other.id, base, deps()));
    expect(err.message).toContain(itemId(1));
    expect(store.items.get(other.id)!.links).toEqual([]);
  });

  test("requires the linked field to exist on the item", async () => {
    const item = store.seed(apiKey);
    expect(
      (await failure(vaultLink(item.id, { ...base, field: "url" }, deps()))).message,
    ).toContain("no `url`");
  });

  test("validates profiles against the project's relic.toml", async () => {
    const item = store.seed(apiKey);
    config = {
      config: {
        project_id: "proj_1",
        profiles: {
          api: { environment: "development", keys: { STRIPE_SECRET_KEY: "STRIPE_SECRET_KEY" } },
          prod: { environment: "production", keys: { STRIPE_SECRET_KEY: "STRIPE_SECRET_KEY" } },
        },
      },
      configPath: "/repo/relic.toml",
      rootDir: "/repo",
    };

    await vaultLink(item.id, { ...base, profile: "api" }, deps());
    expect(store.items.get(item.id)!.links[0]!.profile).toBe("api");

    const shadow = await failure(
      vaultLink(item.id, { ...base, as: "STRIPE_SECRET_KEY", profile: "api" }, deps()),
    );
    expect(shadow.message).toContain("--override");
    expect(
      (await failure(vaultLink(item.id, { ...base, profile: "prod" }, deps()))).message,
    ).toContain("pinned");
    expect(
      (await failure(vaultLink(item.id, { ...base, profile: "web" }, deps()))).message,
    ).toContain("not defined");
    expect(
      (
        await failure(
          vaultLink(
            item.id,
            { ...base, environment: "local", profile: "api", project: "proj_2" },
            deps(),
          ),
        )
      ).message,
    ).toContain("different project");
  });

  test("rejects unsafe output names and profile plus folder", async () => {
    const item = store.seed(apiKey);
    expect((await failure(vaultLink(item.id, { ...base, as: "NOT VALID" }, deps()))).code).toBe(
      "invalid_option",
    );
    expect(
      (await failure(vaultLink(item.id, { ...base, profile: "api", folder: "payments" }, deps())))
        .message,
    ).toContain("not both");
  });
});

describe("vault link asks a person", () => {
  const TICKET = "0123456789abcdef".repeat(4);
  const DESKTOP = { desktop: true, stdin: true, json: true };
  const REVIEW = { review: true, json: true };
  const NEEDS_TERMINAL =
    "Linking a vault field needs a person at an interactive terminal. Run this command yourself, or confirm it in Relic Desktop.";
  const base = { as: "STRIPE_TEST_KEY", field: "value", environment: "development" };
  const action = {
    kind: "vault.link",
    itemId: itemId(1),
    revision: 1,
    field: "value",
    as: "STRIPE_TEST_KEY",
    projectId: "proj_1",
    projectName: "Acme API",
    environmentId: "env_dev",
    environment: "development",
    profile: null,
    folder: null,
    override: false,
  };
  let calls: string[];
  let asked: [ConsentAction, string][];

  beforeEach(() => {
    calls = [];
    asked = [];
    const update = store.updateVaultItem.bind(store);
    store.updateVaultItem = async (item) => {
      calls.push("write");
      return update(item);
    };
  });

  function linkDeps(overrides: Partial<VaultDeps> = {}): VaultDeps {
    return deps({
      readTicket: async () => {
        calls.push("ticket");
        return TICKET;
      },
      hasSession: async () => {
        calls.push("session");
        return true;
      },
      store: async () => {
        calls.push("store");
        return store;
      },
      requestConsent: async (asking, ticket) => {
        calls.push("consent");
        asked.push([structuredClone(asking), ticket]);
      },
      ...overrides,
    });
  }

  function withoutTerminal(): void {
    terminal = createTerminal({ interactive: false, stdinIsTTY: false, stdoutIsTTY: false });
  }

  function expectNothingWritten(): void {
    expect(calls).not.toContain("write");
    for (const item of store.items.values()) expect(item.revision).toBe(1);
  }

  test("a terminal gets one question, and only a yes writes", async () => {
    const item = store.seed(apiKey);
    terminal.answers = [false, true];

    const err = await vaultLink(item.id, base, linkDeps()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultCancelledError);
    expectNothingWritten();
    expect(output()).toBe("");

    await vaultLink(item.id, base, linkDeps());
    const question =
      'Deliver the api key of "Stripe key" to personal runs of "Acme API" as STRIPE_TEST_KEY in "development"?';
    expect(terminal.prompts).toEqual([question, question]);
    expect(store.items.get(item.id)!.links).toEqual([devLink]);
    expect(calls).toEqual(["session", "store", "session", "store", "write"]);
    expect(output()).not.toContain(SECRET);
  });

  test("the question names the folder and cannot carry control characters", async () => {
    const item = store.seed({ ...apiKey, name: "Stripe\u001b[2K\u202ekey" });
    terminal.answers = [false];
    await failure(vaultLink(item.id, { ...base, folder: "payments" }, linkDeps()));
    expect(terminal.prompts).toEqual([
      'Deliver the api key of "Stripe?[2K?key" to personal runs of "Acme API" as STRIPE_TEST_KEY in "development/payments"?',
    ]);
  });

  test("the question and the review name the project that was chosen", async () => {
    const item = store.seed(apiKey);
    const other = { ...base, environment: "local", project: "proj_2" };
    terminal.answers = [false];
    await failure(vaultLink(item.id, other, linkDeps()));
    expect(terminal.prompts).toEqual([
      'Deliver the api key of "Stripe key" to personal runs of "Acme?[2K Web" as STRIPE_TEST_KEY in "local"?',
    ]);

    withoutTerminal();
    await vaultLink(item.id, { ...other, ...REVIEW }, linkDeps());
    expect(jsonOutput()).toEqual({
      action: {
        ...action,
        projectId: "proj_2",
        projectName: "Acme\u001b[2K Web",
        environmentId: "env_other",
        environment: "local",
      },
    });
    expectNothingWritten();
  });

  test("the question says when the personal value replaces the project's", async () => {
    const item = store.seed(apiKey);
    terminal.answers = [false];
    await failure(
      vaultLink(item.id, { ...base, as: "STRIPE_SECRET_KEY", override: true }, linkDeps()),
    );
    expect(terminal.prompts).toEqual([
      'Deliver the api key of "Stripe key" to personal runs of "Acme API" as STRIPE_SECRET_KEY in "development", in place of the project\'s value?',
    ]);
    expectNothingWritten();
  });

  test.each([
    ["stdin or stderr is not a terminal", { interactive: false }, {}],
    ["stdout is not a terminal", { stdoutIsTTY: false }, {}],
    ["this is CI", {}, { CI: "true" }],
    ["a CI job sets only its own variable", {}, { JENKINS_URL: "fixture" }],
  ] as const)("is refused before any request when %s", async (_, shell, env) => {
    const item = store.seed(apiKey);
    terminal = createTerminal({ ...shell, answers: [true] });
    expect((await failure(vaultLink(item.id, base, linkDeps({ env })))).message).toBe(
      NEEDS_TERMINAL,
    );
    expect(calls).toEqual([]);
    expect(terminal.prompts).toEqual([]);
    expectNothingWritten();
  });

  test.each([
    [{ json: true }, "approval_required"],
    [{ desktop: true, json: true }, "approval_required"],
    [{ review: true, desktop: true, json: true }, "invalid_option"],
    [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
    [{ review: true, stdin: true, json: true }, "invalid_option"],
    [{ stdin: true, json: true }, "invalid_option"],
    [{ review: true }, "invalid_option"],
    [{ desktop: true }, "invalid_option"],
    [{ stdin: true }, "invalid_option"],
    [{ desktop: true, stdin: true }, "invalid_option"],
  ] as const)("refuses the flags %o with %s", async (flags, code) => {
    const item = store.seed(apiKey);
    expect((await failure(vaultLink(item.id, { ...base, ...flags }, linkDeps()))).code).toBe(code);
    expect(calls).toEqual([]);
    expect(terminal.prompts).toEqual([]);
    expectNothingWritten();
  });

  test("the review prints exactly the action and changes nothing", async () => {
    withoutTerminal();
    const item = store.seed(apiKey);

    await vaultLink(item.id, { ...base, environment: "DEVELOPMENT", ...REVIEW }, linkDeps());

    expect(jsonOutput()).toEqual({ action });
    expect(Object.keys((jsonOutput() as { action: object }).action)).toEqual(Object.keys(action));
    expect(calls).toEqual(["session", "store"]);
    expect(terminal.prompts).toEqual([]);
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain(apiKey.name);
    expectNothingWritten();
  });

  test.each([
    ["review", REVIEW],
    ["desktop", DESKTOP],
    ["terminal", {}],
  ] as const)("in %s mode a value that exists needs --override", async (_, flags) => {
    const item = store.seed(apiKey);
    folderNames.payments!.push(base.as);
    try {
      for (const [options, target] of [
        [{ as: "STRIPE_SECRET_KEY" }, "STRIPE_SECRET_KEY already exists in development."],
        [{ folder: "payments" }, "STRIPE_TEST_KEY already exists in development/payments."],
      ] as const) {
        expect(
          await failure(vaultLink(item.id, { ...base, ...options, ...flags }, linkDeps())),
        ).toEqual({
          code: "invalid_option",
          message: `${target} Pass --override to replace it with the personal value.`,
          confirmation: "override",
          confirmationMessage: `${target} The personal value replaces it in personal runs.`,
        });
      }
    } finally {
      folderNames.payments!.pop();
    }
    expect(calls).not.toContain("consent");
    expect(terminal.prompts).toEqual([]);
    expectNothingWritten();
  });

  test("the action names the folder or the profile, and an override", async () => {
    withoutTerminal();
    const item = store.seed(apiKey);
    config = {
      config: {
        project_id: "proj_1",
        profiles: {
          api: { environment: "development", keys: { STRIPE_SECRET_KEY: "STRIPE_SECRET_KEY" } },
        },
      },
      configPath: "/repo/relic.toml",
      rootDir: "/repo",
    };
    for (const [options, fields] of [
      [{ folder: "payments" }, { folder: "payments" }],
      [
        { profile: "api", as: "STRIPE_SECRET_KEY", override: true },
        { profile: "api", as: "STRIPE_SECRET_KEY", override: true },
      ],
    ] as const) {
      logSpy.mockClear();
      await vaultLink(item.id, { ...base, ...options, ...REVIEW }, linkDeps());
      expect(jsonOutput()).toEqual({ action: { ...action, ...fields } });
    }
    expectNothingWritten();
  });

  test("the app confirms the reviewed action before the item is written", async () => {
    withoutTerminal();
    const item = store.seed(apiKey);
    await vaultLink(item.id, { ...base, ...REVIEW }, linkDeps());
    const reviewed = (jsonOutput() as { action: ConsentAction }).action;
    logSpy.mockClear();
    calls = [];

    await vaultLink(item.id, { ...base, ...DESKTOP }, linkDeps());

    expect(calls).toEqual(["ticket", "session", "store", "consent", "write"]);
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked[0]![0])).toBe(JSON.stringify(reviewed));
    expect(asked[0]![1]).toBe(TICKET);
    expect(terminal.prompts).toEqual([]);
    expect(store.items.get(item.id)!.links).toEqual([devLink]);
    const document = {
      id: itemId(1),
      name: "Stripe key",
      kind: "api",
      revision: 2,
      updatedAt: 1_700_000_000_001,
      linkCount: 1,
      link: devLink,
    };
    expect(jsonOutput()).toEqual(document);
    expect(Object.keys(jsonOutput() as object)).toEqual(Object.keys(document));
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain(TICKET);
  });

  test.each(["ticket_rejected", "review_changed", "desktop_unsupported"] as const)(
    "a refusal with %s passes through and nothing is written",
    async (code) => {
      withoutTerminal();
      const item = store.seed(apiKey);
      const requestConsent = async () => {
        throw new DesktopConsentError(`Refused: ${code}`, code);
      };
      expect(
        await failure(vaultLink(item.id, { ...base, ...DESKTOP }, linkDeps({ requestConsent }))),
      ).toEqual({ code, message: `Refused: ${code}` });
      expect(terminal.prompts).toEqual([]);
      expect(output()).toBe("");
      expectNothingWritten();
    },
  );

  test("an item that changes while the app confirms is not overwritten", async () => {
    withoutTerminal();
    const item = store.seed(apiKey);
    const changed = { ...item, revision: 2 };
    const requestConsent = async () => {
      store.items.set(item.id, changed);
    };
    const err = await failure(
      vaultLink(item.id, { ...base, ...DESKTOP }, linkDeps({ requestConsent })),
    );
    expect(err).toEqual(ITEM_CHANGED);
    expect(store.items.get(item.id)).toEqual(changed);
  });

  test.each(["CI", "GITHUB_ACTIONS", "RELIC_API_KEY", "RELIC_SERVICE_TOKEN"])(
    "--desktop is refused with %s before the ticket is read",
    async (name) => {
      withoutTerminal();
      const item = store.seed(apiKey);
      const env = { [name]: "fixture" };
      const err = await failure(vaultLink(item.id, { ...base, ...DESKTOP }, linkDeps({ env })));
      expect(err.code).toBe("invalid_option");
      expect(calls).toEqual([]);
      expectNothingWritten();
    },
  );

  test.each([
    ["a missing field", { field: "url" }, "invalid_option"],
    ["an unknown environment", { environment: "local" }, "environment_not_found"],
    ["another environment", { environment: "production" }, "invalid_option"],
    ["an unknown folder", { folder: "cache" }, "folder_not_found"],
    ["different casing", { as: "stripe_secret_key" }, "invalid_option"],
    ["a value without --override", { as: "STRIPE_SECRET_KEY" }, "invalid_option"],
    ["--override without a value", { override: true }, "invalid_option"],
    ["a destination that is linked", { as: "TAKEN" }, "invalid_option"],
  ] as const)("%s fails in every mode before anybody is asked", async (_, options, code) => {
    const item = store.seed(apiKey);
    store.seed({ kind: "secret", name: "other", fields: { value: "v" } }, [
      { ...devLink, as: "TAKEN" },
    ]);
    for (const flags of [{}, REVIEW, DESKTOP]) {
      const err = await failure(vaultLink(item.id, { ...base, ...options, ...flags }, linkDeps()));
      expect(err.code).toBe(code);
      expect(err.message).not.toContain(SECRET);
      expect(err.message).not.toContain(TICKET);
    }
    expect(calls).not.toContain("consent");
    expect(terminal.prompts).toEqual([]);
    expect(output()).toBe("");
    expectNothingWritten();
  });
});

describe("vault unlink and links", () => {
  test("removes only the matching link", async () => {
    const folderLink = { ...devLink, folder: "payments" };
    const item = store.seed(apiKey, [devLink, folderLink]);

    await vaultUnlink(item.id, { as: devLink.as, environment: "development" }, deps());
    expect(output()).toContain(`Unlinked ${devLink.as} in "development" from "${item.name}"`);

    expect(store.items.get(item.id)!.links).toEqual([folderLink]);
    const err = await failure(
      vaultUnlink(item.id, { as: devLink.as, environment: "development" }, deps()),
    );
    expect(err.message).toContain("No matching link");
  });

  test("--json prints the item after the change and the removed links", async () => {
    const folderLink = { ...devLink, folder: "payments" };
    const item = store.seed(apiKey, [devLink, folderLink]);
    const target = { as: devLink.as, environment: "development", json: true };

    await vaultUnlink(item.id, target, deps());

    expect(jsonOutput()).toEqual({
      id: itemId(1),
      name: "Stripe key",
      kind: "api",
      revision: 2,
      updatedAt: 1_700_000_000_001,
      linkCount: 1,
      removed: [devLink],
    });
    expect(output()).not.toContain(SECRET);
    expect((await failure(vaultUnlink(item.id, target, deps()))).code).toBe("invalid_option");
  });

  test("lists links across the vault without values", async () => {
    store.seed(apiKey, [devLink]);
    store.seed(login);

    await vaultLinks(undefined, { json: true }, deps());

    expect(jsonOutput()).toEqual([{ itemId: itemId(1), itemName: "Stripe key", ...devLink }]);
    expect(output()).not.toContain(SECRET);
  });
});

describe("vault expiry", () => {
  test("sets and clears expiry without changing values, name, kind or links", async () => {
    const item = store.seed(apiKey, [devLink]);

    await vaultExpiry(item.id, { at: "2027-01-01T01:00:00+02:00", json: true }, deps());

    const updated = store.items.get(item.id)!;
    expect(updated).toMatchObject({
      name: apiKey.name,
      kind: "api",
      links: [devLink],
      revision: 2,
      fields: { value: SECRET, expires_at: "2027-01-01T01:00:00+02:00" },
    });
    expect(jsonOutput()).toMatchObject({ id: item.id, expiresAt: "2026-12-31T23:00:00.000Z" });

    await vaultExpiry(item.id, { clear: true }, deps());
    expect(store.items.get(item.id)).toMatchObject({
      fields: { value: SECRET },
      links: [devLink],
      revision: 3,
    });
    expect(output()).not.toContain(SECRET);
  });

  test("does not write when nothing changes", async () => {
    const item = store.seed(apiKey);
    await vaultExpiry(item.id, { clear: true }, deps());
    expect(store.items.get(item.id)!.revision).toBe(1);
    expect(output()).toContain("No changes");
  });

  test("an idempotent expiry update still returns metadata-only JSON", async () => {
    const item = store.seed(apiKey);
    await vaultExpiry(item.id, { clear: true, json: true }, deps());
    expect(jsonOutput()).toMatchObject({ id: item.id, revision: 1, expiresAt: null });
    expect(output()).not.toContain(SECRET);
  });

  test("validates options and kinds before writing, without echoing input", async () => {
    const item = store.seed(apiKey);
    const note = store.seed({ kind: "note", name: "n", fields: { body: SECRET } });

    expect((await failure(vaultExpiry(item.id, {}, deps()))).message).toContain("--at");
    expect(
      (await failure(vaultExpiry(item.id, { at: "2027-01-01T00:00:00Z", clear: true }, deps())))
        .message,
    ).toContain("either");
    for (const at of ["2027-01-01T00:00:00", "2027-02-30T00:00:00Z", SECRET]) {
      const err = await failure(vaultExpiry(item.id, { at }, deps()));
      expect(err.code).toBe("invalid_option");
      expect(err.message).not.toContain(at);
    }
    expect(
      (await failure(vaultExpiry(note.id, { at: "2027-01-01T00:00:00Z" }, deps()))).message,
    ).toContain("do not track expiry");
    expect(store.items.get(item.id)!.revision).toBe(1);
    expect(store.items.get(note.id)!.revision).toBe(1);
    expect(output()).not.toContain(SECRET);
  });

  test("requires your own session", async () => {
    const item = store.seed(apiKey);
    const err = await failure(
      vaultExpiry(item.id, { clear: true }, deps({ env: { RELIC_API_KEY: "fixture" } })),
    );
    expect(err.code).toBe("invalid_option");
  });
});

describe("expires_at in existing commands", () => {
  test("interactive add and update never prompt for expiry and keep an existing one", async () => {
    terminal.answers = ["Admin", "alice", SECRET, undefined];
    await vaultAdd({ kind: "login" }, deps());
    expect(terminal.prompts.join("\n")).not.toContain("Expires");

    const item = store.seed({
      ...apiKey,
      fields: { value: SECRET, expires_at: "2027-01-01T00:00:00Z" },
    });
    terminal.answers = [undefined, "rotated", undefined, undefined];
    await vaultUpdate(item.id, {}, deps());
    expect(store.items.get(item.id)!.fields).toEqual({
      value: "rotated",
      expires_at: "2027-01-01T00:00:00Z",
    });
  });

  test("a full --stdin replacement without expires_at removes it with a note", async () => {
    const notes: string[] = [];
    terminal = createTerminal({
      stdinIsTTY: false,
      interactive: false,
      note: (message) => notes.push(message),
    });
    const item = store.seed({
      ...apiKey,
      fields: { value: SECRET, expires_at: "2027-01-01T00:00:00Z" },
    });
    terminal.stdin = JSON.stringify(apiKey);

    await vaultUpdate(item.id, { stdin: true }, deps());

    expect(store.items.get(item.id)!.fields).toEqual({ value: SECRET });
    expect(notes.join("\n")).toContain("expiry was removed");
  });

  test("expiry cannot be linked into a run", async () => {
    const item = store.seed({
      ...apiKey,
      fields: { value: SECRET, expires_at: "2027-01-01T00:00:00Z" },
    });
    const err = await failure(
      vaultLink(
        item.id,
        { as: "EXPIRES", field: "expires_at", environment: "development" },
        deps(),
      ),
    );
    expect(err.message).toContain("cannot be linked");
    expect(store.items.get(item.id)!.links).toEqual([]);
  });

  test("the list JSON contract is unchanged for items with expiry", async () => {
    store.seed({ ...apiKey, fields: { value: SECRET, expires_at: "2027-01-01T00:00:00Z" } });
    await vaultList({ json: true }, deps());
    expect(Object.keys((jsonOutput() as object[])[0]!)).toEqual([
      "id",
      "name",
      "kind",
      "revision",
      "updatedAt",
      "linkCount",
    ]);
  });

  test("opt-in desktop list includes effective expiry only, never fields or links", async () => {
    const api = store.seed(
      {
        ...apiKey,
        fields: { value: SECRET, expires_at: "2027-01-01T00:30:00+02:00" },
      },
      [devLink],
    );
    const cert = store.seed({ kind: "certificate", name: "TLS", fields: { certificate: SECRET } });
    const note = store.seed({ kind: "note", name: "Notes", fields: { body: SECRET } });
    await vaultList({ json: true, withExpiry: true }, deps());
    const rows = jsonOutput() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(3);
    expect(rows.find((s) => s.id === api.id)).toMatchObject({
      expiresAt: "2026-12-31T22:30:00.000Z",
      certificateUnreadable: false,
      linkCount: 1,
    });
    expect(rows.find((s) => s.id === cert.id)).toMatchObject({
      expiresAt: null,
      certificateUnreadable: true,
    });
    expect(rows.find((s) => s.id === note.id)).toMatchObject({
      expiresAt: null,
      certificateUnreadable: false,
    });
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        "certificateUnreadable",
        "expiresAt",
        "id",
        "kind",
        "linkCount",
        "name",
        "revision",
        "updatedAt",
      ]);
    }
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain(devLink.projectId);
  });
});

describe("vault health", () => {
  const NOW = Date.UTC(2027, 0, 1);
  const MALFORMED_CERT = `-----BEGIN CERTIFICATE-----\n${SECRET}\n-----END CERTIFICATE-----\n`;
  const PRIVATE_URL = "postgres://alice:hunter@db.internal.test/app";

  function seedVault() {
    store.seed(
      {
        kind: "login",
        name: "Admin",
        fields: {
          username: "alice",
          password: SECRET,
          url: "https://admin.internal.test",
          expires_at: "2026-12-31T23:30:00-05:00",
        },
      },
      [{ ...devLink, field: "password" }],
    );
    store.seed({
      kind: "database",
      name: "DB",
      fields: { url: PRIVATE_URL, expires_at: "2026-12-01T00:00:00Z" },
    });
    store.seed({
      kind: "certificate",
      name: "TLS",
      fields: { certificate: MALFORMED_CERT, private_key: SECRET },
    });
    store.seed({
      kind: "secret",
      name: "Token",
      fields: { value: SECRET, expires_at: "2030-01-01T00:00:00Z" },
    });
    store.seed({ kind: "note", name: "Recovery codes", fields: { body: SECRET } });
  }

  function expectNoLeak(): void {
    const all = output();
    for (const value of [
      SECRET,
      "alice",
      "admin.internal.test",
      PRIVATE_URL,
      "BEGIN CERTIFICATE",
      "hunter",
    ]) {
      expect(all).not.toContain(value);
    }
  }

  test("prints a metadata-only JSON report", async () => {
    seedVault();
    const before = structuredClone([...store.items.values()]);

    await vaultHealth({ json: true }, deps(), NOW);

    expect(jsonOutput()).toEqual({
      checkedAt: "2027-01-01T00:00:00.000Z",
      withinDays: 30,
      counts: { total: 4, overdue: 1, due_soon: 1, unknown: 1, ok: 1 },
      items: [
        {
          id: itemId(2),
          name: "DB",
          kind: "database",
          status: "overdue",
          expiresAt: "2026-12-01T00:00:00.000Z",
          expirySource: "explicit",
          certificateUnreadable: false,
          linkCount: 0,
        },
        {
          id: itemId(1),
          name: "Admin",
          kind: "login",
          status: "due_soon",
          expiresAt: "2027-01-01T04:30:00.000Z",
          expirySource: "explicit",
          certificateUnreadable: false,
          linkCount: 1,
        },
        {
          id: itemId(3),
          name: "TLS",
          kind: "certificate",
          status: "unknown",
          expiresAt: null,
          expirySource: null,
          certificateUnreadable: true,
          linkCount: 0,
        },
        {
          id: itemId(4),
          name: "Token",
          kind: "secret",
          status: "ok",
          expiresAt: "2030-01-01T00:00:00.000Z",
          expirySource: "explicit",
          certificateUnreadable: false,
          linkCount: 0,
        },
      ],
    });
    expectNoLeak();
    expect([...store.items.values()]).toEqual(before);
  });

  test("prints a readable report without values", async () => {
    seedVault();
    await vaultHealth({ within: "7" }, deps(), NOW);
    const text = output();
    expect(text).toContain("1 overdue · 1 due soon · 1 unknown · 1 ok");
    expect(text).toContain("within 7 days");
    expect(text).toContain("certificate unreadable");
    expect(plain(text)).toMatch(/NAME\s+KIND\s+STATUS\s+EXPIRES\s+LINKS\s+ID\s+NOTE/);
    expect(plain(text)).toMatch(
      /DB\s+database\s+overdue\s+2026-12-01T00:00:00\.000Z \(31d ago\)\s+00000000-0000-4000-8000-000000000002/,
    );
    expect(text).not.toContain("Recovery codes");
    expectNoLeak();
  });

  test("--fail-on-expired fails only when something is overdue", async () => {
    store.seed({ ...apiKey, fields: { value: SECRET, expires_at: "2027-01-10T00:00:00Z" } });
    await vaultHealth({ failOnExpired: true }, deps(), NOW);
    logSpy.mockClear();

    store.seed({ ...apiKey, fields: { value: SECRET, expires_at: "2026-01-01T00:00:00Z" } });
    const err = await vaultHealth({ failOnExpired: true, json: true }, deps(), NOW).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(VaultExpiredError);
    expect((err as VaultExpiredError).overdue).toBe(1);
    expect((jsonOutput() as { counts: { overdue: number } }).counts.overdue).toBe(1);
    expect(toVaultFailure(err).message).toBe("1 vault item is overdue.");
    expectNoLeak();
  });

  test("validates --within and requires your own session", async () => {
    for (const within of ["-1", "1.5", "3651", "", "1e3", SECRET]) {
      const err = await failure(vaultHealth({ within }, deps(), NOW));
      expect(err.code).toBe("invalid_option");
      expect(err.message).not.toContain(SECRET);
    }
    expect((await failure(vaultHealth({}, deps({ hasSession: async () => false })))).code).toBe(
      "not_logged_in",
    );
    expect(
      (await failure(vaultHealth({}, deps({ env: { RELIC_SERVICE_TOKEN: "fixture" } })))).code,
    ).toBe("invalid_option");
  });

  test("store failures do not surface decrypted content", async () => {
    const failing = {
      ...store,
      listVaultItems: async () => {
        throw new Error(`parse error near ${SECRET}`);
      },
    } as unknown as VaultStore;
    const err = await failure(vaultHealth({}, deps({ store: async () => failing }), NOW));
    expect(err.message).not.toContain(SECRET);
  });
});

describe("toVaultFailure", () => {
  const GENERIC = "Vault operation failed. Check your login, item ID and encryption keys.";
  const WRONG_PASSWORD = "Failed to decrypt private key - incorrect password or corrupted data";
  const backend = (code: string) => new ConvexError(JSON.stringify({ code, message: SECRET }));

  test.each([
    ["a missing item", new VaultItemNotFoundError(), "item_not_found", "Vault item not found."],
    [
      "a cancelled password prompt",
      new auth.PasswordPromptCancelledError(),
      "failed",
      "Cancelled. No password was entered.",
    ],
    [
      "an item deleted before the write",
      backend("SECRET_NOT_FOUND"),
      "item_not_found",
      "Vault item not found.",
    ],
    ["no session", backend("UNAUTHORIZED"), "not_logged_in", NOT_LOGGED_IN_MESSAGE],
    [
      "no stored password",
      new Error(NO_PASSWORD_MESSAGE),
      "password_required",
      NO_PASSWORD_MESSAGE,
    ],
    [
      "a wrong stored password",
      new CryptoError("DECRYPTION_FAILED", WRONG_PASSWORD),
      "password_incorrect",
      WRONG_PASSWORD,
    ],
    ["no keys", new Error(NO_KEYS_MESSAGE), "no_keys", NO_KEYS_MESSAGE],
    [
      "a network error",
      new NetworkError("Couldn't reach Relic (network error).", { cause: new Error(SECRET) }),
      "network",
      "Couldn't reach Relic (network error).",
    ],
    [
      "a network error during login",
      new auth.AuthNetworkError(),
      "network",
      "Couldn't reach Relic (network error).",
    ],
    [
      "a concurrent change",
      backend("INVALID_RESOURCE_STATE"),
      ITEM_CHANGED.code,
      ITEM_CHANGED.message,
    ],
    ["another backend error", backend("INVALID_ARGUMENTS"), "failed", GENERIC],
    ["an arbitrary error", new Error(SECRET), "failed", GENERIC],
  ] as const)("maps %s", (_, err, code, message) => {
    expect(toVaultFailure(err)).toEqual({ code, message });
  });
});

describe("a write that the server refuses", () => {
  const GENERIC = "Vault operation failed. Check your login, item ID and encryption keys.";
  const MODE_VARIABLES = ["RELIC_API_KEY", "RELIC_SERVICE_TOKEN"] as const;
  const ID = "3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e";
  const spies: Array<{ mockRestore: () => void }> = [];
  let savedEnv: Array<string | undefined>;
  let exits: number[];
  let refusal: Error;

  beforeEach(() => {
    savedEnv = MODE_VARIABLES.map((name) => process.env[name]);
    for (const name of MODE_VARIABLES) delete process.env[name];
    exits = [];
    const item = { ...store.seed(login), id: ID };
    spies.push(
      spyOn(auth, "validateSession").mockResolvedValue({
        isValid: true,
        isExpired: false,
      } as Awaited<ReturnType<typeof auth.validateSession>>),
      spyOn(vaultStore, "getVaultItem").mockResolvedValue(item),
      spyOn(vaultStore, "removeVaultItem").mockImplementation(async () => {
        throw refusal;
      }),
      spyOn(telemetry, "exitWithTelemetry").mockImplementation(async (code) => {
        exits.push(code);
        return undefined as never;
      }),
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    MODE_VARIABLES.forEach((name, index) => {
      const value = savedEnv[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  });

  async function remove(...flags: string[]) {
    const program = new Command();
    registerVaultCommands(program);
    await program.parseAsync(["vault", "delete", ID, "--yes", ...flags], { from: "user" });
    expect(exits.splice(0)).toEqual([1]);
  }

  test.each([
    [
      "too many requests",
      new ConvexError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      }),
      {
        code: "rate_limited",
        message: "Too many requests. Please wait 7 seconds.",
        retryAfterSeconds: 7,
      },
    ],
    [
      "a missing role",
      new ConvexError({ code: "INSUFFICIENT_PERMISSION", message: "You don't have permission" }),
      { code: "permission_denied", message: "You don't have permission" },
    ],
    ["an unknown error", new Error(SECRET), { code: "failed", message: GENERIC }],
  ] as const)("%s: the document names it and the terminal says the same", async (_, err, error) => {
    refusal = err;
    await remove("--json");
    expect(jsonOutput()).toEqual({ error });
    expect(stderrSpy.mock.calls).toEqual([]);

    logSpy.mockClear();
    await remove();
    expect(logSpy.mock.calls).toEqual([]);
    expect(plain(output()).replace(/\s+/g, " ")).toContain(error.message);
    expect(output()).not.toContain(SECRET);
  });
});

describe("through the real parser, logged out", () => {
  const ID = "3f0d6c1e-8a52-4b7e-9c1d-2f6a7b8c9d0e";

  async function runCli(args: string[], stdin: string) {
    const home = await mkdtemp(join(tmpdir(), "relic-vault-cmd-"));
    try {
      const child = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(import.meta.dir, "..", "index.ts"), ...args],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            APPDATA: home,
            USERPROFILE: home,
            RELIC_TELEMETRY: "false",
          },
          stdin: new TextEncoder().encode(stdin),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      return {
        exitCode: child.exitCode,
        json: JSON.parse(child.stdout.toString()),
        stderr: child.stderr.toString(),
      };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([
    [`delete ${ID} --yes --json`, "not_logged_in"],
    [`unlink ${ID} --as X -e dev --project p --json`, "not_logged_in"],
    [`update ${ID} --stdin --merge --json`, "not_logged_in"],
    [`update ${ID} --stdin --merge --if-revision 0 --json`, "invalid_option"],
    [`delete ${ID} --json`, "invalid_option"],
    ["show --json -- --yes", "invalid_option"],
    [`link ${ID} --as X --field value -e dev --project p --json`, "approval_required"],
    [`link ${ID} --as X --field value -e dev --project p --review --json`, "not_logged_in"],
    [
      `link ${ID} --as X --field value -e dev --project p --desktop --stdin --json`,
      "invalid_option",
    ],
  ])(
    "relic vault %s fails with %s",
    async (line, code) => {
      const { exitCode, json, stderr } = await runCli(["vault", ...line.split(" ")], "{}");
      expect(exitCode).toBe(1);
      expect(json).toEqual({ error: { code, message: expect.any(String) } });
      // A first run prints its welcome text there, so only the failure must be absent.
      expect(stderr).not.toContain(json.error.message);
    },
    30_000,
  );
});

describe("vault reveal --desktop through the real command line", () => {
  async function reveal(args: string[], stdout: "pipe" | "file" = "pipe") {
    const home = await mkdtemp(join(tmpdir(), "relic-vault-reveal-"));
    try {
      const file = Bun.file(join(home, "stdout.txt"));
      const child = Bun.spawn(
        [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "..", "index.ts"),
          "vault",
          "reveal",
          ...args,
        ],
        {
          cwd: home,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            APPDATA: home,
            USERPROFILE: home,
            RELIC_TELEMETRY: "false",
            RELIC_SITE_URL: "http://127.0.0.1:9",
            RELIC_CONVEX_URL: "http://127.0.0.1:9",
            RELIC_CONVEX_SITE_URL: "http://127.0.0.1:9",
          },
          stdin: new Uint8Array(),
          stdout: stdout === "pipe" ? "pipe" : file,
          stderr: "ignore",
        },
      );
      const piped =
        child.stdout instanceof ReadableStream ? await new Response(child.stdout).text() : "";
      const exitCode = await child.exited;
      return { exitCode, json: JSON.parse(stdout === "pipe" ? piped : await file.text()) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }

  test.each([
    ["--desktop --json ID password", "pipe", "approval_required", "needs --stdin"],
    ["--desktop --stdin --json -- ID password", "pipe", "invalid_option", "ticket document"],
    ["--desktop --stdin --json -- ID password", "file", "invalid_option", "only to a pipe"],
  ] as const)(
    "%s with stdout as a %s fails with %s",
    async (line, stdout, code, message) => {
      expect(await reveal(line.split(" "), stdout)).toEqual({
        exitCode: 1,
        json: { error: { code, message: expect.stringContaining(message) } },
      });
    },
    30_000,
  );
});

describe("readBoundedStdin", () => {
  async function* chunks(...parts: (string | Uint8Array)[]) {
    yield* parts;
  }

  test("joins chunks and stops at the byte limit", async () => {
    expect(await readBoundedStdin(chunks("ab", new TextEncoder().encode("cd")), 4)).toBe("abcd");
    await expect(readBoundedStdin(chunks("abc", "de"), 4)).rejects.toThrow("exceeds 4 bytes");
  });

  test("rejects invalid UTF-8", async () => {
    await expect(readBoundedStdin(chunks(new Uint8Array([0xff, 0xfe])), 10)).rejects.toThrow(
      "UTF-8",
    );
  });
});

describe("registerVaultCommands", () => {
  test("registers the vault subcommands without value flags", () => {
    const program = new Command();
    registerVaultCommands(program);
    const vault = program.commands.find((cmd) => cmd.name() === "vault")!;

    expect(vault.commands.map((cmd) => cmd.name())).toEqual([
      "list",
      "add",
      "update",
      "delete",
      "show",
      "reveal",
      "link",
      "unlink",
      "links",
      "expiry",
      "health",
    ]);
    const flags = vault.commands.flatMap((cmd) => cmd.options.map((option) => option.long));
    for (const forbidden of ["--value", "--password", "--secret", "--name", "--fields"]) {
      expect(flags).not.toContain(forbidden);
    }
    const reveal = vault.commands.find((cmd) => cmd.name() === "reveal")!;
    expect(reveal.options.map((option) => option.long)).not.toContain("--yes");
  });
});
