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

test("drops an error that holds a submitted value", async () => {
  const generic = "Relic could not finish the command.";
  const message = (stderr: string, secret: string) =>
    errorOf(() => assertSuccess({ exitCode: 1, stdout: "", stderr }, [secret])).message;

  const result = await runCli(FAKE, ["fail"], { input: "s3cret" });
  expect(errorOf(() => assertSuccess(result, ["s3cret"])).message).toBe(generic);
  expect(message("Bad value: s3cret", " s3cret\n")).toBe(generic);
  expect(message("Bad value: s3\x1b[31mcret\x1b[0m", "s3cret")).toBe(generic);
  expect(message(String.raw`Bad value: {"v":"a\"b\\c\nd"}`, 'a"b\\c\nd')).toBe(generic);
  expect(message("Bad line: second", "first\nsecond\n")).toBe(generic);
  expect(message("Bad value: s3cret", "s3\x1b[31mcret")).toBe(generic);
  expect(message("\x1b[31mYour account has no active plan\x1b[0m", "s3cret")).toBe(
    "Your account has no active plan",
  );
});

test("drops a submitted value from an error in JSON", () => {
  const stdout = JSON.stringify({ error: { code: "failed", message: 'Bad: {"v":"a\\"b"}' } });
  const error = errorOf(() => parseJson({ exitCode: 1, stdout, stderr: "" }, ['a"b']));
  expect(error.message).toBe("Relic could not finish the command.");
  expect(error.stack).not.toContain('a\\"b');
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
