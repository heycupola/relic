import { stripVTControlCharacters } from "node:util";
import { DOT_DONE, DOT_FRAMES, DOT_INTERVAL, type DotShape, dotShape } from "@repo/tui/utils/dots";
import ora, { type Options, type Ora } from "ora";
import pc from "picocolors";
import { drawsDots, type Status, statusLines } from "./ui";

export type { Ora } from "ora";

const LANDING_MS = 30;

const spinners = new Set<Ora>();

/**
 * Stops the spinners that are spinning, so that a prompt has the terminal to itself. The
 * returned function starts them again.
 */
export function pauseSpinners(): () => void {
  const paused = [...spinners].filter((spinner) => spinner.isSpinning);
  for (const spinner of paused) spinner.stop();
  return () => {
    for (const spinner of paused) spinner.start();
  };
}

interface DotOptions {
  /** Lets the dots land as a tick, which takes 180 ms. Off where a command waits to start. */
  landing?: boolean;
}

/**
 * An ora spinner with the dot animations of Relic. The drawing follows the text, and a result
 * takes its line as a status line of `ui`. Without an interactive terminal, or without Unicode,
 * it is a plain ora spinner.
 */
export default function dots(options?: string | Options, { landing = true }: DotOptions = {}): Ora {
  const settings = typeof options === "string" ? { text: options } : options;
  const stream = (settings?.stream ?? process.stderr) as NodeJS.WriteStream;
  // ora divides by the width to know how many lines to clear, and with 0 it clears without end.
  const hasNoWidth = () => stream.columns === 0;
  const spinner = ora(hasNoWidth() ? { ...settings, isEnabled: false } : settings);
  spinners.add(spinner);
  // Only a spinner that animates draws again, and its terminal can lose its width later.
  if (spinner.isEnabled) {
    const render = spinner.render.bind(spinner);
    spinner.render = () => (hasNoWidth() ? spinner : render());
  }
  if (!drawsDots(spinner)) return spinner;

  let text = spinner.text;
  let shape: DotShape | undefined;
  const draw = () => {
    const next = dotShape(stripVTControlCharacters(text));
    if (next === shape) return;
    shape = next;
    spinner.spinner = { interval: DOT_INTERVAL, frames: [...DOT_FRAMES[next]] };
  };
  draw();
  spinner.color = "magenta";

  Object.defineProperty(spinner, "text", {
    get: () => text,
    set: (value: string | undefined) => {
      text = value ?? "";
      draw();
    },
  });

  const persist = (kind: Status, message = text) => {
    spinner.stop();
    for (const line of statusLines(kind, message, stream)) stream.write(`${line}\n`);
    return spinner;
  };

  spinner.succeed = (message) => {
    const fits = stripVTControlCharacters(text).length + 4 < (stream.columns ?? 80);
    if (landing && shape && spinner.isSpinning && fits && !text.includes("\n")) {
      spinner.stop();
      // The command prints or exits right after this call, so the dots have to land before it returns.
      for (const frame of DOT_DONE[shape]) {
        stream.write(`\r${pc.green(frame)} ${text}`);
        Bun.sleepSync(LANDING_MS);
      }
      stream.write("\r\u001B[K");
    }
    return persist("ok", message);
  };
  spinner.fail = (message) => persist("fail", message);
  spinner.warn = (message) => persist("warn", message);
  spinner.info = (message) => persist("note", message);

  return spinner;
}
