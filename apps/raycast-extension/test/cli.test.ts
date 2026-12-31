import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { assertSuccess, parseJson, RelicError, resolveCliPath, runCli } from "../src/lib/cli";

const FAKE = join(import.meta.dir, "fake-relic");

function errorOf(run: () => unknown): RelicError {
  try {
    run();
  } catch (error) {
    if (error instanceof RelicError) return error;
    throw error;
  }
  throw new Error("Expected a RelicError");
}

afterEach(() => {
  delete process.env.RELIC_API_KEY;
});

test("finds the CLI in the usual places, in order", () => {
  const installed = new Set(["/usr/local/bin/relic", "/home/a/.relic/bin/relic"]);
  const isExecutable = (path: string) => installed.has(path);
  expect(resolveCliPath("", "/home/a", isExecutable)).toBe("/usr/local/bin/relic");
  expect(resolveCliPath("~/.relic/bin/relic", "/home/a", isExecutable)).toBe(
    "/home/a/.relic/bin/relic",
  );
  expect(errorOf(() => resolveCliPath("", "/home/b", () => false)).kind).toBe("not_installed");
  expect(errorOf(() => resolveCliPath("relic", "/home/a", () => true)).message).toContain(
    "absolute",
  );
});

test("sends input over stdin and drops Relic tokens from the environment", async () => {
  process.env.RELIC_API_KEY = "token-from-parent";
  const { stdout } = await runCli(FAKE, ["secrets", "set", "KEY"], { input: "s3cret" });
  expect(stdout).toContain("args:secrets set KEY\nstdin:s3cret\nkey:\nhome:/");
});

test("reports a timeout and a missing executable", async () => {
  const timeout = await runCli(FAKE, ["sleep"], { timeoutMs: 50 }).catch((error) => error);
  expect(timeout.kind).toBe("timeout");
  const missing = await runCli("/nowhere/relic", []).catch((error) => error);
  expect(missing.kind).toBe("not_installed");
});

test("never puts the CLI's text in an error", async () => {
  const secret = "abc&12/3";
  const forms = [
    secret,
    String.raw`{"v":"abc\u002612/3"}`,
    String.raw`{"v":"abc&12\/3"}`,
    "abc&\n12/3",
    "abc\x1b[31m&12/3",
    "YWJjJjEyLzM=",
    // Texts that pick a kind of error must not carry the rest along.
    `Not logged in ${secret}`,
    `No password set ${secret}`,
    `unknown option ${secret}`,
  ];
  for (const text of forms) {
    for (const code of ["failed", "invalid_option", "not_logged_in", "new_code", secret]) {
      const stdout = JSON.stringify({ error: { code, message: text } });
      const errors = [
        errorOf(() => assertSuccess({ exitCode: 1, stdout: "", stderr: text })),
        errorOf(() => parseJson({ exitCode: 1, stdout: text, stderr: text })),
        errorOf(() => parseJson({ exitCode: 1, stdout, stderr: text })),
      ];
      for (const error of errors) {
        expect(error.stack).toContain(error.message);
        expect(error.stack).not.toContain(text);
        expect(error.stack).not.toContain("abc");
        expect(error.cause).toBeUndefined();
      }
    }
  }
  const result = await runCli(FAKE, ["fail"], { input: "s3cret" });
  expect(errorOf(() => assertSuccess(result)).message).toBe("Relic could not finish the command.");
});

test("explains known errors in its own words", () => {
  const stdout = JSON.stringify({ error: { code: "plan_required", message: "s3cret" } });
  expect(errorOf(() => parseJson({ exitCode: 1, stdout, stderr: "" })).message).toBe(
    "Your Relic plan does not include this.",
  );
});

test("reads JSON below the first-run welcome text", () => {
  const stdout = '\n  relic v1.0.0\n\n[\n  { "id": "a" }\n]\n';
  expect(parseJson<unknown>({ exitCode: 0, stdout, stderr: "" })).toEqual([{ id: "a" }]);
});

test("never puts stdout in an error", () => {
  const error = errorOf(() => parseJson({ exitCode: 0, stdout: "s3cret", stderr: "" }));
  expect(error.message).not.toContain("s3cret");
});

test("classifies the CLI's errors", () => {
  const json = (code: string, message: string) => ({
    exitCode: 1,
    stdout: JSON.stringify({ error: { code, message } }),
    stderr: "",
  });
  const kind = (result: Parameters<typeof parseJson>[0]) => errorOf(() => parseJson(result)).kind;
  expect(kind(json("not_logged_in", "Not logged in."))).toBe("not_logged_in");
  expect(kind(json("failed", "No password set. Run `relic`."))).toBe("locked");
  expect(kind(json("password_required", "This Mac can't unlock."))).toBe("locked");
  expect(kind(json("password_incorrect", "Stored password doesn't work."))).toBe("locked");
  expect(kind(json("no_keys", "Set it up first."))).toBe("no_keys");
  expect(kind({ exitCode: 1, stdout: "", stderr: "No encryption keys found." })).toBe("no_keys");
  expect(kind(json("failed", "Server error"))).toBe("failed");
  expect(kind({ exitCode: 1, stdout: "", stderr: "error: unknown command 'get'" })).toBe(
    "outdated",
  );
});
