import { stripVTControlCharacters } from "node:util";
import {
  DOT_DONE,
  DOT_FRAMES,
  DOT_INTERVAL,
  DOT_TICK,
  type DotShape,
  dotShape,
} from "@repo/tui/utils/dots";
import ora, { type Options, type Ora } from "ora";
import pc from "picocolors";

export type { Ora } from "ora";

const LANDING_MS = 30;

interface DotOptions {
  /** Lets the dots land as a tick, which takes 180 ms. Off where a command waits to start. */
  landing?: boolean;
}

/**
 * An ora spinner with the dot animations of Relic. The drawing follows the text. Without an
 * interactive terminal, or without Unicode, it is a plain ora spinner.
 */
export default function dots(options?: string | Options, { landing = true }: DotOptions = {}): Ora {
  const spinner = ora(options);
  if (!spinner.isEnabled || spinner.spinner.frames[0] === "-") return spinner;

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

  spinner.succeed = (message) => {
    const stream = process.stderr;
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
    return spinner.stopAndPersist({ symbol: pc.green(DOT_TICK), text: message });
  };

  return spinner;
}
