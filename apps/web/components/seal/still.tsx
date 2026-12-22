import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";

/** The seal as a picture, for places where a live one would be too much. */
export function SealStill({ className }: { className?: string }) {
  return (
    <Image
      src="/seal.webp"
      alt=""
      width={1400}
      height={1400}
      sizes="30rem"
      draggable={false}
      className={cn("pointer-events-none aspect-square select-none", className)}
    />
  );
}
