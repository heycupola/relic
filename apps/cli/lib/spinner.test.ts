import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { DOT_BANG, DOT_CROSS, DOT_POINT, DOT_TICK } from "@repo/tui/utils/dots";
import dots, { pauseSpinners } from "./spinner";

const script = `
  import dots from ${JSON.stringify(join(import.meta.dir, "spinner.ts"))};
  const spinner = dots("Preparing project key...").start();
  spinner.text = "Saving...";
  spinner.succeed("Saved");
  dots({ text: "Hidden", isSilent: true }).start().succeed("Hidden");
`;

const results = `
  import dots from ${JSON.stringify(join(import.meta.dir, "spinner.ts"))};
  dots("Waiting for approval...").start().fail("The code expired. Run \`relic login\` again.");
  dots("Checking authentication...").start().warn("Not logged in");
  dots("Looking for changes...").start().info("Nothing to push");
  dots("Saving...").start().succeed("Saved");
`;

describe("dots", () => {
  test.skipIf(process.platform === "win32")(
    "ends in a drawing of dots for each kind of result in a terminal",
    async () => {
      const env: Record<string, string | undefined> = { ...process.env, TERM: "xterm-256color" };
      for (const name of ["CI", "NO_COLOR"]) delete env[name];

      let output = "";
      const decoder = new TextDecoder();
      const child = Bun.spawn([process.execPath, "-e", results], {
        env,
        terminal: {
          cols: 80,
          rows: 24,
          data(_terminal, chunk) {
            output += decoder.decode(chunk, { stream: true });
          },
        },
      });
      expect(await child.exited).toBe(0);
      // What the terminal still holds can arrive after the exit.
      for (let wait = 0; wait < 100 && !output.includes("Saved\r\n"); wait++) await Bun.sleep(10);
      child.terminal?.close();

      const text = stripVTControlCharacters(output).replaceAll("\r\n", "\n");
      // The first sentence takes the line of the spinner. The next step sits under it.
      expect(text).toContain(`${DOT_CROSS} The code expired\n    Run relic login again.\n`);
      expect(text).toContain(`${DOT_BANG} Not logged in\n`);
      expect(text).toContain(`${DOT_POINT} Nothing to push\n`);
      expect(text).toContain(`${DOT_TICK} Saved\n`);
      expect(text).not.toMatch(/[✔✖⚠ℹ]/);
    },
  );

  test.skipIf(process.platform === "win32").each([
    ["from the start", 0],
    ["after a resize", 80],
  ])("stops drawing in a terminal without a width, %s", async (_name, cols) => {
    const env: Record<string, string | undefined> = { ...process.env, TERM: "xterm-256color" };
    for (const name of ["CI", "NO_COLOR"]) delete env[name];

    // Bun's terminal takes no width of 0, so the child sets what such a terminal reports.
    const narrow = `
      import dots from ${JSON.stringify(join(import.meta.dir, "spinner.ts"))};
      if (${cols} === 0) {
        Object.defineProperty(process.stderr, "columns", { value: 0, writable: true });
      }
      const spinner = dots("Waiting for approval...").start();
      Object.defineProperty(process.stderr, "columns", { value: 0, writable: true });
      await Bun.sleep(400);
      spinner.succeed("Saved");
    `;
    let output = "";
    const decoder = new TextDecoder();
    const child = Bun.spawn([process.execPath, "-e", narrow], {
      env,
      timeout: 4000,
      terminal: {
        cols: 80,
        rows: 24,
        data(_terminal, chunk) {
          if (output.length < 100_000) output += decoder.decode(chunk, { stream: true });
        },
      },
    });
    expect(await child.exited).toBe(0);
    for (let wait = 0; wait < 100 && !output.includes("Saved\r\n"); wait++) await Bun.sleep(10);
    child.terminal?.close();

    expect(output).toContain("Waiting for approval...");
    expect(output).toContain("Saved\r\n");
    expect(output.length).toBeLessThan(2000);
  });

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

describe("pauseSpinners", () => {
  test("stops the spinners that are spinning and starts only those again", () => {
    const stream = {
      isTTY: true,
      columns: 80,
      write: () => true,
      cursorTo: () => true,
      clearLine: () => true,
      moveCursor: () => true,
    } as unknown as NodeJS.WriteStream;
    const options = { stream, isEnabled: true, discardStdin: false };
    const finished = dots({ ...options, text: "Checking authentication..." })
      .start()
      .stop();
    const waiting = dots(options);
    const spinning = dots({ ...options, text: "Verifying password..." }).start();
    try {
      const resume = pauseSpinners();
      expect(spinning.isSpinning).toBe(false);

      resume();
      expect(spinning.isSpinning).toBe(true);
      expect(spinning.text).toBe("Verifying password...");
      expect(finished.isSpinning).toBe(false);
      expect(waiting.isSpinning).toBe(false);
    } finally {
      spinning.stop();
    }
  });
});
