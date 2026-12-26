import { useEffect, useState } from "react";
import { DOT_DONE, DOT_FRAMES, DOT_INTERVAL, dotShape } from "../utils/dots";

/** What the dots do: they run while there is work, and land as a tick when it is done. */
export type DotState = "running" | "done" | "off";

/** The current frame of the dots for a message. */
export function useDots(message: string, state: DotState = "running"): string {
  const shape = dotShape(message);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    setFrame(0);
    if (state === "off") return;
    const last = state === "done" ? DOT_DONE[shape].length - 1 : Number.POSITIVE_INFINITY;
    let current = 0;
    const interval = setInterval(() => {
      current += 1;
      setFrame(current);
      if (current >= last) clearInterval(interval);
    }, DOT_INTERVAL);
    return () => clearInterval(interval);
  }, [shape, state]);

  if (state === "off") return "";
  const frames = state === "done" ? DOT_DONE[shape] : DOT_FRAMES[shape];
  return frames[frame % frames.length]!;
}
