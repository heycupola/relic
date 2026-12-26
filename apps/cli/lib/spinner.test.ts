import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const script = `
  import dots from ${JSON.stringify(join(import.meta.dir, "spinner.ts"))};
  const spinner = dots("Preparing project key...").start();
  spinner.text = "Saving...";
  spinner.succeed("Saved");
  dots({ text: "Hidden", isSilent: true }).start().succeed("Hidden");
`;

describe("dots", () => {
  test("prints plain lines without dots when the output is not a terminal", () => {
    const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
    const output = result.stderr.toString();
    expect(result.exitCode).toBe(0);
    expect(output).toContain("- Preparing project key...\n");
    expect(output).toContain(" Saved\n");
    expect(output).not.toContain("Hidden");
    expect(output).not.toMatch(/[\u2800-\u28ff]/);
  });
});
