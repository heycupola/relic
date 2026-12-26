import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The child looks at `process.stdin` and lets the event loop turn before it reads, as a command
// does between its imports and its `--stdin` read.
const script = `
  const { stdinChunks } = await import(${JSON.stringify(join(import.meta.dir, "stdin.ts"))});
  void process.stdin.isTTY;
  await new Promise((resolve) => setTimeout(resolve, 20));
  let total = 0;
  for await (const chunk of stdinChunks()) total += chunk.byteLength;
  process.stdout.write(String(total));
`;
const argv = [process.execPath, "--no-install", "--no-env-file", "-e", script];

describe("stdinChunks", () => {
  test("reads a regular file of any size after the stream was looked at", () => {
    const dir = mkdtempSync(join(tmpdir(), "relic-stdin-"));
    try {
      const file = join(dir, "input");
      for (const size of [0, 1, 4096, 65_535, 65_536, 200_000]) {
        writeFileSync(file, "a".repeat(size));
        const child = Bun.spawnSync(argv, {
          stdin: Bun.file(file),
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(child.stderr.toString()).toBe("");
        expect(child.stdout.toString()).toBe(String(size));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads a pipe that is written in parts", async () => {
    const child = Bun.spawn(argv, { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    child.stdin.write("a");
    await child.stdin.flush();
    await Bun.sleep(50);
    child.stdin.write("bc");
    await child.stdin.end();
    expect(await new Response(child.stdout).text()).toBe("3");
    expect(await child.exited).toBe(0);
  });
});
