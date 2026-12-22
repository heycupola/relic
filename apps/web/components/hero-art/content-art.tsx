"use client";

import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";
import { useEffect, useRef } from "react";
import { contentScene, CONTENT_SIZE } from "./content";

const SOURCES = {
  book: "/relic-book.png",
  layers: "/relic-layers.png",
  keycap: "/relic-keycap.png",
  safe: "/relic-safe.webp",
};

export type ContentArtwork = keyof typeof SOURCES;

interface ContentArtProps {
  artwork: ContentArtwork;
  className?: string;
  /** Loads the drawing right away. Leave it off below the fold. */
  priority?: boolean;
}

export function ContentArt({ artwork, className, priority = false }: ContentArtProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !image || !ctx || !window.IntersectionObserver) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const target = { x: CONTENT_SIZE / 2, y: CONTENT_SIZE / 2, strength: 0 };
    const frame = {
      time: 0,
      font: getComputedStyle(canvas).fontFamily,
      pointer: { ...target },
    };
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let draw: ReturnType<typeof contentScene> | undefined;
    let visible = false;
    let disposed = false;
    let request = 0;
    let previous = 0;

    const tick = (now: number) => {
      if (disposed || !visible || document.hidden || !draw) return;
      if (!motion.matches) request = requestAnimationFrame(tick);
      if (previous && now - previous < 32) return;
      const delta = previous ? Math.min(0.08, (now - previous) / 1000) : 0;
      previous = now;
      if (motion.matches) {
        frame.time = 0;
        frame.pointer.x = CONTENT_SIZE / 2;
        frame.pointer.y = CONTENT_SIZE / 2;
        frame.pointer.strength = 0;
      } else {
        frame.time += delta;
        const ease = 1 - Math.exp(-delta * 12);
        for (const key of ["x", "y", "strength"] as const) {
          frame.pointer[key] += (target[key] - frame.pointer[key]) * ease;
        }
      }
      ctx.save();
      draw(ctx, frame);
      ctx.restore();
      if (!image.hidden) image.hidden = true;
    };

    const sync = () => {
      cancelAnimationFrame(request);
      previous = 0;
      tick(performance.now());
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });
    observer.observe(canvas);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);

    const move = (event: PointerEvent) => {
      if (motion.matches) return;
      const bounds = canvas.getBoundingClientRect();
      target.x = ((event.clientX - bounds.left) / bounds.width) * CONTENT_SIZE;
      target.y = ((event.clientY - bounds.top) / bounds.height) * CONTENT_SIZE;
      target.strength = 1;
    };
    const leave = () => {
      target.strength = 0;
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", move);
    canvas.addEventListener("pointerleave", leave);

    image
      .decode()
      .then(() => {
        if (disposed) return;
        draw = contentScene(image);
        sync();
      })
      .catch(() => {
        // The static drawing remains visible if image decoding or pixel reads fail.
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(request);
      observer.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", move);
      canvas.removeEventListener("pointerleave", leave);
      image.hidden = false;
      ctx.clearRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
    };
  }, [artwork]);

  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative aspect-square select-none [filter:invert(1)_hue-rotate(180deg)_brightness(0.74)_saturate(1.1)] dark:[filter:saturate(0.83)]",
        className,
      )}
    >
      <Image
        ref={imageRef}
        alt=""
        src={SOURCES[artwork]}
        width={800}
        height={800}
        unoptimized
        priority={priority}
        draggable={false}
        className="h-auto w-full"
      />
      <canvas
        ref={canvasRef}
        width={CONTENT_SIZE * 2}
        height={CONTENT_SIZE * 2}
        className="absolute inset-0 size-full font-mono"
      />
    </div>
  );
}
