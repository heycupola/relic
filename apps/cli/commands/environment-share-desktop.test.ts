import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Id } from "@repo/backend";
import { fingerprintPublicKey } from "@repo/backend/convex/lib/accessRequestSchema";
import {
  createProjectKey,
  CryptoError,
  encryptWithAES,
  exportPublicKey,
  generateRSAKeyPair,
} from "@repo/crypto";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import { NetworkError } from "../lib/api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE, PROJECT_ID_REQUIRED_MESSAGE } from "../lib/cli";
import {
  assertDesktopAllowed,
  type ConsentAction,
  DesktopConsentError,
  type DesktopFlags,
} from "../lib/desktop-consent";
import { EnvironmentShareError, type EnvironmentReview } from "../lib/environment-share";
import type { JsonErrorCode } from "../lib/json";
import { plain } from "../lib/ui.capture";
import {
  envRefresh,
  envShare,
  type PublicationDeps,
  registerEnvironmentShareCommands,
} from "./environment-share";

const TICKET = "fedcba9876543210".repeat(4);
const SHARE_ID = "share_1" as Id<"environmentShare">;
const EMAIL = "bob@example.invalid";
const REVIEW: DesktopFlags = { review: true, json: true };
const DESKTOP: DesktopFlags = { desktop: true, stdin: true, json: true };

let review: EnvironmentReview;
let privateKey: CryptoKey;
let stdout: string[] = [];
let stderr: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeAll(async () => {
  const [owner, recipient] = await Promise.all([generateRSAKeyPair(), generateRSAKeyPair()]);
  privateKey = owner.privateKey;
  const { projectKey, encryptedProjectKey } = await createProjectKey(
    await exportPublicKey(owner.publicKey),
  );
  const recipientPublicKey = await exportPublicKey(recipient.publicKey);
  review = {
    descriptor: {
      projectId: "project_1" as Id<"project">,
      environmentId: "environment_1" as Id<"environment">,
      environment: "staging",
      ownerId: "alice",
      ownerEmail: "alice@example.invalid",
      recipientId: "bob",
      recipientEmail: EMAIL,
      recipientFingerprint: await fingerprintPublicKey(recipientPublicKey),
      sourceDigest: "source-digest",
      revision: 2,
    },
    projectName: "Shop",
    encryptedProjectKey,
    recipientPublicKey,
    entries: [
      {
        folder: "db",
        folderId: "folder_1" as Id<"folder">,
        key: "URL",
        encryptedValue: await encryptWithAES(projectKey, "fixture-db"),
      },
      {
        folder: null,
        folderId: null,
        key: "TOKEN",
        encryptedValue: await encryptWithAES(projectKey, "fixture-root"),
      },
    ],
  };
});

beforeEach(() => {
  stdout = [];
  stderr = [];
  spies.push(
    spyOn(console, "log").mockImplementation((line: unknown) => {
      stdout.push(String(line));
    }),
    spyOn(console, "error").mockImplementation((line: unknown) => {
      stderr.push(String(line));
    }),
    spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      stderr.push(String(chunk));
      return true;
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

function makeDeps(overrides: Partial<PublicationDeps> = {}) {
  const calls: string[] = [];
  const asked: Array<{ action: ConsentAction; ticket: string }> = [];
  const published: Array<Parameters<PublicationDeps["publish"]>[0]> = [];
  const note =
    <A extends unknown[], R>(name: string, run: (...args: A) => R) =>
    (...args: A): R => {
      calls.push(name);
      return run(...args);
    };
  const deps: PublicationDeps = {
    isLocalLogin: () => true,
    isTerminal: () => false,
    hasActiveSession: note("session", async () => true),
    confirm: async () => {
      throw new Error("unexpected prompt");
    },
    revoke: async () => {
      throw new Error("unexpected revoke");
    },
    resolveProject: async (id) => id ?? null,
    identity: note("identity", async () => ({
      id: "alice",
      unlock: note("unlock", async () => privateKey),
    })),
    review: note("review", async () => review),
    confirmPublication: note("typed email", async () => true),
    publish: note("publish", async (publication) => {
      published.push(publication);
      return "share_9";
    }),
    assertDesktopAllowed: note("allowed", () => {}),
    readTicket: note("ticket", async () => TICKET),
    requestConsent: note("consent", async (action, ticket) => {
      asked.push({ action, ticket });
    }),
    exit: async (code) => {
      calls.push(`exit ${code}`);
      return undefined as never;
    },
    ...overrides,
  };
  return { deps, calls, asked, published };
}

const share = (flags: DesktopFlags, deps: PublicationDeps) =>
  envShare(EMAIL, { project: "project_1", environment: "staging", ...flags }, deps);
const refresh = (flags: DesktopFlags, deps: PublicationDeps) => envRefresh(SHARE_ID, flags, deps);
const targets = [
  { name: "share", run: share, kind: "env.share", shareId: null },
  { name: "refresh", run: refresh, kind: "env.refresh", shareId: SHARE_ID },
];

function takeJson() {
  const text = stdout.splice(0).join("\n");
  return { text, document: JSON.parse(text) };
}

/** The error document of a run that must have failed with exit code 1 and an empty stderr. */
function takeError(calls: string[]): { code: string; message: string } {
  const { document } = takeJson();
  expect(Object.keys(document)).toEqual(["error"]);
  expect(stderr).toEqual([]);
  expect(calls.at(-1)).toBe("exit 1");
  return document.error;
}

describe.each(targets)("$name for Relic Desktop", ({ run, kind, shareId }) => {
  test("--review prints the action and changes nothing", async () => {
    const { deps, calls } = makeDeps();
    await run(REVIEW, deps);
    const { text, document } = takeJson();
    expect(Object.keys(document)).toEqual(["action"]);
    expect(document.action).toMatchObject({
      kind,
      shareId,
      revision: 2,
      entries: [
        { folder: null, key: "TOKEN" },
        { folder: "db", key: "URL" },
      ],
    });
    expect(calls).toEqual(["session", "identity", "review"]);
    expect(stderr).toEqual([]);
    for (const hidden of [
      review.encryptedProjectKey,
      review.recipientPublicKey,
      ...review.entries.map((entry) => entry.encryptedValue),
    ]) {
      expect(text).not.toContain(hidden);
    }
  });

  test("--desktop asks once, for what --review printed, and then publishes", async () => {
    await run(REVIEW, makeDeps().deps);
    const { action } = takeJson().document;

    const { deps, calls, asked, published } = makeDeps();
    await run(DESKTOP, deps);
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked[0]!.action)).toBe(JSON.stringify(action));
    expect(asked[0]!.ticket).toBe(TICKET);
    expect(calls).toEqual([
      "allowed",
      "ticket",
      "session",
      "identity",
      "review",
      "consent",
      "unlock",
      "publish",
    ]);
    expect(published[0]!.descriptor).toEqual(review.descriptor);
    expect(published[0]!.shareId).toBe(shareId ?? undefined);

    const { text, document } = takeJson();
    expect(JSON.stringify(document)).toBe(
      JSON.stringify({
        id: "share_9",
        revision: 2,
        projectId: "project_1",
        environment: "staging",
        recipient: EMAIL,
        recipientFingerprint: review.descriptor.recipientFingerprint,
        keyCount: 2,
      }),
    );
    expect(text).not.toContain(TICKET);
    expect(text).not.toContain("fixture-");
    expect(stderr).toEqual([]);
  });

  test("a refused consent keeps its code and message, and nothing is unlocked", async () => {
    const codes: JsonErrorCode[] = [
      "desktop_unavailable",
      "desktop_unsupported",
      "approval_busy",
      "approval_failed",
      "ticket_rejected",
      "review_changed",
    ];
    for (const code of codes) {
      const { deps, calls } = makeDeps({
        requestConsent: async () => {
          throw new DesktopConsentError(`Refused with ${code}.`, code);
        },
      });
      await run(DESKTOP, deps);
      expect(takeError(calls)).toEqual({ code, message: `Refused with ${code}.` });
      expect(calls).not.toContain("unlock");
      expect(calls).not.toContain("publish");
      expect(calls).not.toContain("typed email");
    }
  });

  test("an unusable review is refused before the question", async () => {
    for (const flags of [REVIEW, DESKTOP]) {
      const { deps, calls } = makeDeps({
        review: async () => ({
          ...review,
          descriptor: { ...review.descriptor, recipientFingerprint: "other" },
        }),
      });
      await run(flags, deps);
      expect(takeError(calls)).toEqual({
        code: "failed",
        message: "The environment recipient or owner could not be verified.",
      });
      for (const step of ["consent", "unlock", "publish"]) expect(calls).not.toContain(step);
    }
  });

  test("a wrong combination of flags does nothing", async () => {
    const cases: Array<[DesktopFlags, JsonErrorCode]> = [
      [{ review: true, desktop: true, stdin: true, json: true }, "invalid_option"],
      [{ review: true, stdin: true, json: true }, "invalid_option"],
      [{ json: true }, "invalid_option"],
      [{ desktop: true, json: true }, "approval_required"],
    ];
    for (const [flags, code] of cases) {
      const { deps, calls } = makeDeps({ isTerminal: () => true });
      await run(flags, deps);
      expect(takeError(calls).code).toBe(code);
      expect(calls).toEqual(["exit 1"]);
    }
  });

  test("without --json a wrong combination is answered as text", async () => {
    const cases: Array<[DesktopFlags, string]> = [
      [{ review: true }, "--review needs --json."],
      [{ desktop: true }, "--desktop needs --json."],
      [{ desktop: true, stdin: true }, "--desktop needs --json."],
      [{ stdin: true }, "--stdin needs --desktop."],
    ];
    for (const [flags, message] of cases) {
      const { deps, calls } = makeDeps({ isTerminal: () => true });
      await run(flags, deps);
      expect(plain(stderr.splice(0).join(""))).toContain(message);
      expect(stdout).toEqual([]);
      expect(calls).toEqual(["exit 1"]);
    }
  });

  test("--desktop is refused in CI and with a machine login before the ticket is read", async () => {
    for (const env of [{ CI: "1" }, { RELIC_API_KEY: "x" }, { RELIC_SERVICE_TOKEN: "x" }]) {
      const { deps, calls } = makeDeps({ assertDesktopAllowed: () => assertDesktopAllowed(env) });
      await run(DESKTOP, deps);
      expect(takeError(calls).code).toBe("invalid_option");
      expect(calls).toEqual(["exit 1"]);
    }
  });

  test("a bad ticket document stops before the session is read", async () => {
    const { deps, calls } = makeDeps({
      readTicket: async () => {
        throw new DesktopConsentError("Bad ticket document.", "invalid_option");
      },
    });
    await run(DESKTOP, deps);
    expect(takeError(calls)).toEqual({ code: "invalid_option", message: "Bad ticket document." });
    expect(calls).toEqual(["allowed", "exit 1"]);
  });

  test("the failures that every command shares keep their codes", async () => {
    const fail = (err: Error) => async () => {
      throw err;
    };
    const locked = (err: Error) => async () => ({ id: "alice", unlock: fail(err) });
    const wrongPassword = new CryptoError("DECRYPTION_FAILED", "Failed to decrypt private key");
    const both: Array<[Partial<PublicationDeps>, JsonErrorCode]> = [
      [{ isLocalLogin: () => false }, "failed"],
      [{ hasActiveSession: async () => false }, "not_logged_in"],
      [{ identity: fail(new EnvironmentShareError(NO_KEYS_MESSAGE)) }, "no_keys"],
      [{ review: fail(new NetworkError("Couldn't reach Relic.")) }, "network"],
    ];
    const afterConsent: typeof both = [
      [{ identity: locked(new EnvironmentShareError(NO_PASSWORD_MESSAGE)) }, "password_required"],
      [{ identity: locked(wrongPassword) }, "password_incorrect"],
      [{ publish: fail(new NetworkError("Couldn't reach Relic.")) }, "network"],
    ];
    for (const [flags, cases] of [
      [REVIEW, both],
      [DESKTOP, [...both, ...afterConsent]],
    ] as const) {
      for (const [overrides, code] of cases) {
        const { deps, calls, published } = makeDeps(overrides);
        await run(flags, deps);
        expect(takeError(calls).code).toBe(code);
        expect(published).toEqual([]);
      }
    }
  });

  test("a change that the server finds at the publication is review_changed", async () => {
    const changed = "Environment, recipient or revision changed. Review the share again.";
    const { deps, calls } = makeDeps({
      publish: async () => {
        throw new ConvexError({
          code: "INVALID_RESOURCE_STATE",
          message: changed,
          reviewChanged: true,
        });
      },
    });
    await run(DESKTOP, deps);
    expect(takeError(calls)).toEqual({ code: "review_changed", message: changed });

    // The same server code without the marker is another refusal, and stays `failed`.
    const fresh = makeDeps({
      publish: async () => {
        throw new ConvexError({ code: "INVALID_RESOURCE_STATE", message: "Not fresh." });
      },
    });
    await run(DESKTOP, fresh.deps);
    expect(takeError(fresh.calls)).toEqual({ code: "failed", message: "Not fresh." });
  });

  test("a recipient who can't be found is shown in the server's words", async () => {
    const message =
      "No account that you can share with has this email. Its owner first has to run `relic member allow alice@example.invalid`.";
    const { deps, calls } = makeDeps({
      review: async () => {
        throw new ConvexError({ code: "INVALID_RESOURCE_STATE", message });
      },
    });
    await run(REVIEW, deps);
    expect(takeError(calls)).toEqual({ code: "failed", message });
    expect(calls).not.toContain("unlock");
  });

  test("a server message is cleaned", async () => {
    const { deps, calls } = makeDeps({
      review: async () => {
        throw new ConvexError({ code: "INVALID_RESOURCE_STATE", message: "Bad\u001b[2J name." });
      },
    });
    await run(REVIEW, deps);
    expect(takeError(calls)).toEqual({ code: "failed", message: "Bad?[2J name." });
  });

  test("without the flags it needs a terminal and the typed email", async () => {
    const piped = makeDeps();
    await run({}, piped.deps);
    expect(plain(stderr.splice(0).join(""))).toContain(
      "A terminal is required to review this action.",
    );
    expect(stdout).toEqual([]);
    expect(piped.calls).toEqual(["exit 1"]);

    const { deps, calls } = makeDeps({ isTerminal: () => true });
    await run({}, deps);
    expect(calls).toEqual(["session", "identity", "review", "typed email", "unlock", "publish"]);
    expect(plain(stdout.join("\n"))).toMatch(/^\S Published revision 2\. Share ID: share_9$/);
    expect(stderr).toEqual([]);
  });
});

test("another target than asked is refused before the question", async () => {
  const { descriptor } = review;
  for (const edit of [
    { projectId: "project_2" as Id<"project"> },
    { environment: "production" },
    { recipientEmail: "eve@example.invalid" },
  ]) {
    for (const flags of [REVIEW, DESKTOP]) {
      const { deps, calls } = makeDeps({
        review: async () => ({ ...review, descriptor: { ...descriptor, ...edit } }),
      });
      await share(flags, deps);
      expect(takeError(calls)).toEqual({
        code: "failed",
        message: "Relic returned a different share target.",
      });
      for (const step of ["consent", "unlock", "publish"]) expect(calls).not.toContain(step);
    }
  }
});

test("share without a project is no_config", async () => {
  for (const flags of [REVIEW, DESKTOP]) {
    const { deps, calls } = makeDeps({ resolveProject: async () => null });
    await share(flags, deps);
    expect(takeError(calls)).toEqual({ code: "no_config", message: PROJECT_ID_REQUIRED_MESSAGE });
    expect(calls).not.toContain("review");
  }
});

test("both commands register the options for Relic Desktop", () => {
  const env = new Command("env");
  registerEnvironmentShareCommands(env);
  for (const name of ["share", "refresh"]) {
    const command = env.commands.find((item) => item.name() === name)!;
    const flags = command.options.map((option) => option.long);
    expect(flags).toEqual(expect.arrayContaining(["--review", "--desktop", "--stdin", "--json"]));
  }
});
