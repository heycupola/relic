"use client";

import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";
import { useEffect, useRef } from "react";
import type { SealPose } from "./scene";

/** The still in `public/seal.webp` is rendered with this pose and field of view. */
export const REST: SealPose = { tilt: [-0.42, 0.16], seam: 0.03 };
export const FOV = 0.225;

const FRAME_MS = 1000 / 40;
/** Frames slower than this lower the resolution until the seal turns smoothly. */
const SLOW_MS = 34;
const MIN_SCALE = 0.75;

interface SealProps {
  className?: string;
  priority?: boolean;
  /** Holds the halves apart, for example while a vault unlocks. */
  parted?: boolean;
}

/** The mark as an object. It turns toward the pointer, and its halves part as you come closer. */
export function Seal({ className, priority, parted = false }: SealProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const partedRef = useRef(parted);
  partedRef.current = parted;

  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!canvas || !image || motion.matches) return;

    let disposed = false;
    let stop: (() => void) | undefined;

    const start = async () => {
      const [{ createSealScene }] = await Promise.all([import("./scene"), document.fonts.ready]);
      if (disposed) return;
      const scene = createSealScene(canvas, FOV);
      if (!scene) return;

      const target = { x: 0, y: 0, near: 0 };
      const eased = { x: 0, y: 0, near: 0 };
      let scale = Math.min(window.devicePixelRatio * 1.5, 2);
      let request = 0;
      let visible = false;
      let previous = 0;
      let time = 0;
      let slow = 0;

      const resize = () => {
        const size = Math.round(canvas.clientWidth * scale);
        if (size > 0 && size !== canvas.width) scene.resize(size, size);
      };

      const tick = (now: number) => {
        request = requestAnimationFrame(tick);
        const elapsed = now - previous;
        if (previous && elapsed < FRAME_MS) return;
        const delta = previous ? Math.min(elapsed, 80) / 1000 : 0;
        slow = previous && elapsed > SLOW_MS ? slow + 1 : Math.max(0, slow - 0.5);
        previous = now;
        if (slow > 12 && scale > MIN_SCALE) {
          scale = Math.max(MIN_SCALE, scale * 0.8);
          slow = 0;
          resize();
        }
        time += delta;
        const ease = 1 - Math.exp(-delta * 4.5);
        eased.x += (target.x - eased.x) * ease;
        eased.y += (target.y - eased.y) * ease;
        const near = partedRef.current ? 1.6 : target.near;
        eased.near += (near - eased.near) * ease;
        scene.render({
          tilt: [
            REST.tilt[0] + eased.x * 0.34 + Math.sin(time * 0.45) * 0.05,
            REST.tilt[1] + eased.y * 0.16 + Math.sin(time * 0.37) * 0.02,
          ],
          seam: REST.seam + eased.near * 0.09 + Math.sin(time * 0.6) * 0.012,
        });
        // Swap only once a frame is on screen, so the still never blinks.
        canvas.dataset.ready = "true";
        image.style.visibility = "hidden";
      };

      const sync = () => {
        cancelAnimationFrame(request);
        previous = 0;
        if (visible && !document.hidden && !motion.matches) request = requestAnimationFrame(tick);
      };
      const observer = new IntersectionObserver(([entry]) => {
        visible = Boolean(entry?.isIntersecting);
        sync();
      });
      const sizes = new ResizeObserver(resize);
      const move = (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        target.x = (event.clientX / window.innerWidth) * 2 - 1;
        target.y = (event.clientY / window.innerHeight) * 2 - 1;
        const box = canvas.getBoundingClientRect();
        const distance = Math.hypot(
          event.clientX - (box.left + box.width / 2),
          event.clientY - (box.top + box.height / 2),
        );
        target.near = Math.max(0, 1 - distance / (box.width * 0.6));
      };
      const lost = () => {
        image.style.visibility = "";
        delete canvas.dataset.ready;
        stop?.();
      };

      resize();
      observer.observe(canvas);
      sizes.observe(canvas);
      window.addEventListener("pointermove", move, { passive: true });
      document.addEventListener("visibilitychange", sync);
      motion.addEventListener("change", sync);
      canvas.addEventListener("webglcontextlost", lost);
      stop = () => {
        cancelAnimationFrame(request);
        observer.disconnect();
        sizes.disconnect();
        window.removeEventListener("pointermove", move);
        document.removeEventListener("visibilitychange", sync);
        motion.removeEventListener("change", sync);
        canvas.removeEventListener("webglcontextlost", lost);
      };
    };
    start().catch(() => {
      // The still image stays if the scene can't load.
    });

    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  return (
    <div aria-hidden="true" className={cn("relative aspect-square select-none", className)}>
      <Image
        ref={imageRef}
        src="/seal.webp"
        alt=""
        width={1600}
        height={1600}
        sizes="(max-width: 48rem) 110vw, 60vw"
        priority={priority}
        draggable={false}
        className="absolute inset-0 size-full"
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 size-full font-mono opacity-0 data-[ready=true]:opacity-100"
      />
    </div>
  );
}
