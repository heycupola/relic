"use client";

import { useEffect, useRef } from "react";
import { glyph, noise } from "./hero-art/graphics";

const DURATION_MS = 520;

function scrambled(text: string, progress: number, time: number) {
  let output = "";
  for (let i = 0; i < text.length; i++) {
    const settled = progress > (i / text.length) * 0.65 + noise(i) * 0.35;
    output += settled || text[i] === " " ? text[i] : glyph(noise(i + 7), time);
  }
  return output;
}

/** Text that settles out of the same glyphs as the lock when it changes. */
export function CipherText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(text);

  useEffect(() => {
    const element = ref.current;
    if (!element || previous.current === text) return;
    previous.current = text;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / DURATION_MS);
      element.textContent = scrambled(text, progress, now / 90);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    tick(start);
    return () => {
      cancelAnimationFrame(frame);
      element.textContent = text;
    };
  }, [text]);

  return (
    <span className={className}>
      <span className="sr-only select-none">{text}</span>
      <span ref={ref} aria-hidden="true">
        {text}
      </span>
    </span>
  );
}
