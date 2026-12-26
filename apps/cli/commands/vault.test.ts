import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { CryptoError } from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import type { Environment } from "../lib/api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE } from "../lib/cli";
import type { ConfigResult } from "../lib/config";
import { toJsonFailure } from "../lib/failure";
import { capturePrinter, plain } from "../lib/ui.capture";
import type { VaultInput, VaultLink } from "../lib/vault-model";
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

const rootNames = ["DATABASE_URL", "STRIPE_SECRET_KEY"];
const folderNames: Record<string, string[]> = { payments: ["STRIPE_WEBHOOK_SECRET"] };

class FakeStore implements VaultStore {
  items = new Map<string, VaultRecord>();
  next = 1;

  seed(input: VaultInput, links: VaultLink[] = []): VaultRecord {
    const id = `item_${this.next++}`;
    const record = { ...input, id, revision: 1, updatedAt: 1_700_000_000_000, links };
    this.items.set(id, record);
    return record;
  }

  async listVaultItems() {
    return [...this.items.values()];
  }
  async getVaultItem(id: string) {
    const item = this.items.get(id);
    if (!item) throw new Error("Vault item not found.");
    return structuredClone(item);
  }
  async createVaultItem(input: VaultInput) {
    return this.seed(input);
  }
  async updateVaultItem(item: VaultRecord) {
    const current = this.items.get(item.id);
    if (!current || current.revision !== item.revision) throw new Error("Stale write.");
    const updated = { ...item, revision: item.revision + 1, updatedAt: item.updatedAt + 1 };
    this.items.set(item.id, updated);
    return updated;
  }
  async removeVaultItem(item: VaultRecord) {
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
        id: "item_1",
        name: "Stripe sandbox",
        kind: "login",
        revision: 1,
        updatedAt: 1_700_000_000_000,
        linkCount: 1,
      },
      {
        id: "item_2",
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
      id: "item_1",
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

  test("rejects malformed references before reaching the store", async () => {
    expect((await failure(vaultUpdate("../x", { stdin: true }, deps()))).message).toBe(
      "Invalid vault item reference.",
    );
  });
});

describe("vault delete", () => {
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
      "Stripe sandbox  login      1  item_1",
      "Stripe key      api           item_2",
    ]);
    expect(
      printed((to) =>
        renderVaultList(
          [{ ...items[1]!, expiresAt: "2027-01-01T00:00:00.000Z", certificateUnreadable: true }],
          to,
        ),
      ),
    ).toEqual([
      "NAME        KIND  EXPIRES                   ID      NOTE",
      "Stripe key  api   2027-01-01T00:00:00.000Z  item_2  check certificate",
    ]);
    expect(printed((to) => renderVaultList([], to))).toEqual([
      expect.stringMatching(/^\S No vault items\. Add one with relic vault add\.$/),
    ]);
  });

  test("shows an item and its links by name, never by value", () => {
    const text = printed((to) => renderVaultItem(store.seed(login, [devLink]), to));
    expect(text).toContain("ID        item_1");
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

    terminal = createTerminal();
    expect(
      (await failure(vaultReveal(item.id, "password", deps({ env: { CI: "true" } })))).message,
    ).toContain("CI");

    terminal.answers = [false];
    expect(await vaultReveal(item.id, "password", deps()).catch((e: unknown) => e)).toBeInstanceOf(
      VaultCancelledError,
    );
    expect(terminal.revealed).toEqual([]);
  });

  test("reveal rejects missing and malformed field names", async () => {
    const item = store.seed(login);
    expect((await failure(vaultReveal(item.id, "url", deps()))).message).toContain("no `url`");
    const err = await failure(vaultReveal(item.id, SECRET.toUpperCase(), deps()));
    expect(err.message).toBe("Unknown field.");
  });
});

describe("vault link", () => {
  const base = { as: "STRIPE_TEST_KEY", field: "value", environment: "development" };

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
    expect(err.message).toContain("item_1");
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

  test("lists links across the vault without values", async () => {
    store.seed(apiKey, [devLink]);
    store.seed(login);

    await vaultLinks(undefined, { json: true }, deps());

    expect(jsonOutput()).toEqual([{ itemId: "item_1", itemName: "Stripe key", ...devLink }]);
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
          id: "item_2",
          name: "DB",
          kind: "database",
          status: "overdue",
          expiresAt: "2026-12-01T00:00:00.000Z",
          expirySource: "explicit",
          certificateUnreadable: false,
          linkCount: 0,
        },
        {
          id: "item_1",
          name: "Admin",
          kind: "login",
          status: "due_soon",
          expiresAt: "2027-01-01T04:30:00.000Z",
          expirySource: "explicit",
          certificateUnreadable: false,
          linkCount: 1,
        },
        {
          id: "item_3",
          name: "TLS",
          kind: "certificate",
          status: "unknown",
          expiresAt: null,
          expirySource: null,
          certificateUnreadable: true,
          linkCount: 0,
        },
        {
          id: "item_4",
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
      /DB\s+database\s+overdue\s+2026-12-01T00:00:00\.000Z \(31d ago\)\s+item_2/,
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

test("--json codes name why the vault stays locked, without the error's own text", () => {
  const generic = toVaultFailure(new Error(SECRET)).message;
  const wrongPassword = new CryptoError(
    "DECRYPTION_FAILED",
    "Failed to decrypt private key - incorrect password or corrupted data",
  );
  for (const [err, code] of [
    [new Error(NO_KEYS_MESSAGE), "no_keys"],
    [new Error(NO_PASSWORD_MESSAGE), "password_required"],
    [wrongPassword, "password_incorrect"],
    [new Error(SECRET), "failed"],
  ] as const) {
    expect(toJsonFailure(err, toVaultFailure(err))).toEqual({ code, message: generic });
  }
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
