import { ptr } from "bun:ffi";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { RunnerBridge } from "../ffi/bridge";
import { isCompiledBinaryPath } from "../ffi/helper";

// Exercises the runner through the same FFI path as `relic run`. Compile it
// with `bun build --compile` and place the runner library next to the binary
// to also cover standalone library resolution.

const PARENT_ONLY = "RELIC_SMOKE_PARENT_ONLY";
// On macOS and Linux the runner replaces the calling process with the command, so each call is
// made in a copy of this script that finds its request in this variable.
const HANDOFF = "RELIC_SMOKE_HANDOFF";
const RUNNER_RETURNED = "runner returned ";
const RUNNER_RETURNED_EXIT = 99;

if (!process.env[PARENT_ONLY]) {
  console.error(`Set ${PARENT_ONLY} in the parent environment before running this script.`);
  process.exit(1);
}

const isWindows = process.platform === "win32";
const runner = await RunnerBridge.getInstance();

function callRunner(command: string[], secrets: Record<string, string>): number {
  const commandBuffer = Buffer.from(`${JSON.stringify(command)}\0`, "utf-8");
  const secretsBuffer = Buffer.from(`${JSON.stringify(secrets)}\0`, "utf-8");
  try {
    return runner.runWithSecrets(ptr(commandBuffer), ptr(secretsBuffer));
  } finally {
    commandBuffer.fill(0);
    secretsBuffer.fill(0);
  }
}

const handoff = process.env[HANDOFF];
if (handoff) {
  const request = JSON.parse(handoff) as { command: string[]; secrets: Record<string, string> };
  const code = callRunner(request.command, request.secrets);
  // Only reached when the runner could not start the command.
  console.log(`${RUNNER_RETURNED}${code}`);
  process.exit(RUNNER_RETURNED_EXIT);
}

interface Handoff {
  /** The command's exit code, or the runner's return value when the command did not start. */
  code: number;
  pid: number;
  stdout: string;
}

function handOff(command: string[], secrets: Record<string, string>): Handoff {
  const self = isCompiledBinaryPath(import.meta.dir)
    ? [process.execPath]
    : [process.execPath, import.meta.path];
  const child = Bun.spawnSync(self, {
    env: { ...process.env, [HANDOFF]: JSON.stringify({ command, secrets }) },
    stdin: "inherit",
    stdout: "pipe",
    stderr: "inherit",
  });
  const stdout = child.stdout.toString();
  const returned = stdout.split("\n").find((line) => line.startsWith(RUNNER_RETURNED));
  const code =
    child.exitCode === RUNNER_RETURNED_EXIT && returned
      ? Number(returned.slice(RUNNER_RETURNED.length))
      : (child.exitCode ?? 1);
  return { code, pid: child.pid, stdout };
}

function run(command: string[], secrets: Record<string, string> = {}): number {
  return isWindows ? callRunner(command, secrets) : handOff(command, secrets).code;
}

const tempDir = mkdtempSync(join(tmpdir(), "relic-runner-smoke-"));
const failures: string[] = [];

function check(name: string, actual: number, expected: number) {
  const ok = actual === expected;
  console.log(`${ok ? "ok" : "FAIL"} - ${name} (exit ${actual}, expected ${expected})`);
  if (!ok) failures.push(name);
}

try {
  check(
    "propagates exit code",
    run(isWindows ? ["cmd", "/C", "exit 7"] : ["sh", "-c", "exit 7"]),
    7,
  );

  if (isWindows) {
    writeFileSync(
      join(tempDir, "relic-smoke-check.cmd"),
      [
        "@echo off",
        'if not "%RELIC_SMOKE_SECRET%"=="injected" exit /b 2',
        `if defined ${PARENT_ONLY} exit /b 3`,
        "if not defined SystemRoot exit /b 4",
        "exit /b 0",
        "",
      ].join("\r\n"),
    );
    check(
      "resolves .cmd via PATHEXT, injects secrets, clears parent env",
      run(["relic-smoke-check"], {
        RELIC_SMOKE_SECRET: "injected",
        PATH: `${tempDir}${delimiter}${process.env.PATH ?? ""}`,
      }),
      0,
    );
  } else {
    check(
      "injects secrets, clears parent env",
      run(["sh", "-c", `test "$RELIC_SMOKE_SECRET" = injected && test -z "$${PARENT_ONLY}"`], {
        RELIC_SMOKE_SECRET: "injected",
      }),
      0,
    );

    const replaced = handOff(["sh", "-c", "echo $$"], {});
    check(
      "the command replaces the calling process",
      replaced.code === 0 && replaced.stdout.trim() === String(replaced.pid) ? 0 : 1,
      0,
    );
  }

  check("reports a missing program", run(["relic-smoke-program-that-does-not-exist"]), -1);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`${failures.length} runner smoke check(s) failed`);
  process.exit(1);
}
