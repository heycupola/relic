"use client";

import Image from "next/image";
import { useContext, useEffect, useRef } from "react";
import type { Alternative } from "./alternatives";
import styles from "./canvas.module.css";
import { type Draw, type Frame, HEIGHT, WIDTH } from "./graphics";
import { lockScene, type LockVariant } from "./locks";
import { dissolve } from "./markdown";
import { HeroTransition } from "./transition";

export type ArtVariant = LockVariant | Alternative;

async function createScene(variant: ArtVariant, image: HTMLImageElement): Promise<Draw> {
  if (variant === "orb" || variant === "monogram" || variant === "flow") {
    const { alternativeScene } = await import("./alternatives");
    return alternativeScene(variant);
  }
  await image.decode();
  return lockScene(image, variant);
}

export function HeroCanvas({ variant }: { variant: ArtVariant }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const transition = useContext(HeroTransition);

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !image || !ctx || !window.IntersectionObserver) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const target = { x: WIDTH / 2, y: HEIGHT / 2, strength: 0 };
    const frame: Frame = {
      time: 0,
      font: getComputedStyle(canvas).fontFamily,
      pointer: { ...target },
    };
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let draw: Draw | undefined;
    let visible = false;
    let disposed = false;
    let request = 0;
    let previous = 0;
    let cancelReveal: (() => void) | undefined;

    const tick = (now: number) => {
      if (disposed || !visible || document.hidden || !draw || cancelReveal) return;
      if (!motion.matches) request = requestAnimationFrame(tick);
      if (previous && now - previous < 32) return;
      const delta = previous ? Math.min(0.08, (now - previous) / 1000) : 0;
      previous = now;
      frame.time += delta;
      const ease = 1 - Math.exp(-delta * 12);
      for (const key of ["x", "y", "strength"] as const) {
        frame.pointer[key] += (target[key] - frame.pointer[key]) * ease;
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
      target.x = ((event.clientX - bounds.left) / bounds.width) * WIDTH;
      target.y = ((event.clientY - bounds.top) / bounds.height) * HEIGHT;
      target.strength = 1;
    };
    const leave = () => {
      target.strength = 0;
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", move);
    canvas.addEventListener("pointerleave", leave);

    // Keep the server-rendered image until a frame is actually on screen.
    createScene(variant, image)
      .then((scene) => {
        if (disposed) return;
        draw = scene;
        sync();
      })
      .catch(() => {
        // The static lock remains visible if image decoding or pixel reads fail.
      });

    if (transition) {
      transition.current = (navigate) => {
        if (
          !visible ||
          !image.hidden ||
          motion.matches ||
          canvas.getBoundingClientRect().bottom < 100
        )
          return false;
        try {
          cancelReveal ??= dissolve(ctx, frame.font, navigate);
          return Boolean(cancelReveal);
        } catch {
          return false;
        }
      };
    }

    return () => {
      disposed = true;
      if (transition) transition.current = null;
      cancelReveal?.();
      cancelAnimationFrame(request);
      observer.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", move);
      canvas.removeEventListener("pointerleave", leave);
      image.hidden = false;
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
    };
  }, [variant, transition]);

  return (
    <div aria-hidden="true" className={styles.art} data-variant={variant}>
      <Image
        ref={imageRef}
        alt=""
        src="/relic-lock.webp"
        width={900}
        height={1080}
        unoptimized
        priority
        draggable={false}
        className="h-auto w-[62%]"
      />
      <canvas
        ref={canvasRef}
        width={WIDTH * 2}
        height={HEIGHT * 2}
        className="absolute inset-0 size-full font-mono"
      />
    </div>
  );
}
