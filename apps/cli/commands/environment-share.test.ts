import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { PasswordPromptCancelledError } from "@repo/auth";
import type { Id } from "@repo/backend";
import { ConvexError } from "convex/values";
import { NetworkError } from "../lib/api";
import { NO_KEYS_MESSAGE, NOT_LOGGED_IN_MESSAGE } from "../lib/cli";
import { EnvironmentShareError } from "../lib/environment-share";
import { toJsonFailure } from "../lib/failure";
import { capturePrinter, plain } from "../lib/ui.capture";
import {
  envRevoke,
  renderPublicationReview,
  renderShares,
  type ShareCommandDeps,
  toShareFailure,
} from "./environment-share";

const FINGERPRINT = "ab12cd34ef56";

describe("renderShares", () => {
  const row = {
    id: "share_1" as Id<"environmentShare">,
    project: "Shop",
    environment: "development",
    otherParty: "alice@example.com",
    revision: 3,
    keyCount: 12,
  };

  test("shows the key, then one table for each direction", () => {
    const { lines, to } = capturePrinter();
    renderShares(
      {
        fingerprint: FINGERPRINT,
        received: [row],
        sent: [{ ...row, project: null, environment: null, otherParty: "bad\u001b[2J" }],
      },
      to,
    );
    expect(lines).toEqual([
      "Your key  AB12 CD34 EF56",
      "",
      "Received",
      "ID       PROJECT  ENVIRONMENT  FROM               REVISION  KEYS",
      "share_1  Shop     development  alice@example.com        v3    12",
      "",
      "Sent",
      "ID       PROJECT  ENVIRONMENT  TO       REVISION  KEYS",
      "share_1  —        —            bad?[2J        v3    12",
    ]);
  });

  test("says so when a direction is empty", () => {
    const { lines, to } = capturePrinter();
    renderShares({ fingerprint: FINGERPRINT, received: [], sent: [] }, to);
    expect(lines).toEqual([
      "Your key  AB12 CD34 EF56",
      "",
      "Received",
      "Nobody has shared an environment with you",
      "",
      "Sent",
      "You haven't shared an environment",
    ]);
  });
});

describe("renderPublicationReview", () => {
  test("shows the recipient and every key name, never a value", () => {
    const { lines, to } = capturePrinter();
    const entry = { folderId: null, encryptedValue: "ciphertext" };
    renderPublicationReview(
      {
        projectName: "Shop",
        descriptor: {
          environment: "development",
          recipientEmail: "alice@example.com",
          recipientFingerprint: FINGERPRINT,
        },
        entries: [
          { ...entry, folder: null, key: "API_KEY" },
          { ...entry, folder: "db", key: "DATABASE_URL" },
        ],
      } as Parameters<typeof renderPublicationReview>[0],
      to,
    );
    expect(lines).toEqual([
      "Project      Shop",
      "Environment  development",
      "Recipient    alice@example.com",
      "Fingerprint  AB12 CD34 EF56",
      "Verify this fingerprint with the recipient using relic env shares",
      "",
      "Every key in this environment, including folders (2)",
      "/API_KEY",
      "db/DATABASE_URL",
      "",
      expect.stringMatching(
        /^\S This read-only share has no expiry\. Already delivered values cannot be recalled\.$/,
      ),
    ]);
  });
});

test("--json names the failures that every command shares", () => {
  const code = (err: unknown) => toJsonFailure(err, toShareFailure(err)).code;
  expect(code(new EnvironmentShareError(NO_KEYS_MESSAGE))).toBe("no_keys");
  expect(code(new EnvironmentShareError(NOT_LOGGED_IN_MESSAGE))).toBe("not_logged_in");
  expect(code(new NetworkError("unreachable"))).toBe("network");
  expect(code(new EnvironmentShareError("Repeated page while loading shares."))).toBe("failed");
});

test("--json names an environment that the project does not have", () => {
  const err = new ConvexError({ code: "ENVIRONMENT_NOT_FOUND", message: "Environment not found" });
  expect(toJsonFailure(err, toShareFailure(err))).toEqual({
    code: "environment_not_found",
    message: "Environment not found",
  });
});

test("a cancelled password prompt keeps its own message", () => {
  expect(toShareFailure(new PasswordPromptCancelledError())).toEqual({
    code: "failed",
    message: "Cancelled. No password was entered.",
  });
});

describe("envRevoke", () => {
  const ID = "share_1" as Id<"environmentShare">;
  let stdout: string[] = [];
  let stderr: string[] = [];
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    stdout = [];
    stderr = [];
    spies.push(
      spyOn(console, "log").mockImplementation((line: unknown) => {
        stdout.push(String(line));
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

  function makeDeps(overrides: Partial<ShareCommandDeps> = {}) {
    const calls: string[] = [];
    const deps: ShareCommandDeps = {
      isLocalLogin: () => {
        calls.push("login check");
        return true;
      },
      isTerminal: () => false,
      hasActiveSession: async () => true,
      confirm: async () => {
        calls.push("confirm");
        return true;
      },
      revoke: async (id) => {
        calls.push(`revoke ${id}`);
      },
      exit: async (code) => {
        calls.push(`exit ${code}`);
        return undefined as never;
      },
      ...overrides,
    };
    return { deps, calls };
  }

  test("--yes --json needs no terminal", async () => {
    const { deps, calls } = makeDeps();
    await envRevoke(ID, { yes: true, json: true }, deps);
    expect(JSON.parse(stdout.join("\n"))).toEqual({ id: "share_1", revoked: true });
    expect(stderr).toEqual([]);
    expect(calls).toEqual(["login check", "revoke share_1"]);
  });

  test("--yes prints the same line as a confirmed question", async () => {
    await envRevoke(ID, { yes: true }, makeDeps().deps);
    const [line] = stdout.splice(0);
    expect(plain(line!)).toMatch(/^\S Share removed\b/);

    const asked = makeDeps({ isTerminal: () => true });
    await envRevoke(ID, {}, asked.deps);
    expect(stdout[0]).toBe(line!);
    expect(asked.calls).toEqual(["login check", "confirm", "revoke share_1"]);
  });

  test("--json without --yes is refused before any check", async () => {
    const { deps, calls } = makeDeps();
    await envRevoke(ID, { json: true }, deps);
    expect(JSON.parse(stdout.join("\n"))).toEqual({
      error: {
        code: "invalid_option",
        message:
          "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).",
      },
    });
    expect(stderr).toEqual([]);
    expect(calls).toEqual(["exit 1"]);
  });

  test("without --yes it still needs a terminal and an answer", async () => {
    const { deps, calls } = makeDeps();
    await envRevoke(ID, {}, deps);
    expect(plain(stderr.join(""))).toContain("A terminal is required to review this action.");
    expect(calls).toEqual(["login check", "exit 1"]);

    stderr = [];
    const declined = makeDeps({ isTerminal: () => true, confirm: async () => false });
    await envRevoke(ID, {}, declined.deps);
    expect(plain(stderr.join(""))).toContain("Cancelled. Nothing was removed.");
    expect(declined.calls).toEqual(["login check", "exit 1"]);
  });

  test("a server refusal keeps its details and its cleaned message", async () => {
    const { deps, calls } = makeDeps({
      revoke: async () => {
        throw new ConvexError({
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many\u001b[2J requests.",
          retryAfterSeconds: 7,
        });
      },
    });
    await envRevoke(ID, { yes: true, json: true }, deps);
    expect(JSON.parse(stdout.join("\n"))).toEqual({
      error: { code: "rate_limited", message: "Too many?[2J requests.", retryAfterSeconds: 7 },
    });
    expect(calls).toEqual(["login check", "exit 1"]);
  });

  test("--yes keeps the login, CI and session checks", async () => {
    for (const [overrides, code] of [
      [{ isLocalLogin: () => false }, "failed"],
      [{ hasActiveSession: async () => false }, "not_logged_in"],
    ] as Array<[Partial<ShareCommandDeps>, string]>) {
      stdout = [];
      const { deps, calls } = makeDeps(overrides);
      await envRevoke(ID, { yes: true, json: true }, deps);
      expect(JSON.parse(stdout.join("\n"))).toMatchObject({ error: { code } });
      expect(calls).not.toContain("revoke share_1");
      expect(calls).toContain("exit 1");
      expect(stderr).toEqual([]);
    }
  });
});
