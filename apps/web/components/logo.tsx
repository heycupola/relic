import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";

/** Width and height of the lockup file, which is also the box the footer draws. */
export const LOGO_WIDTH = 390;
export const LOGO_HEIGHT = 104;

/** The Relic mark with its name. */
export function Logo({ className }: { className?: string }) {
  return (
    <Image
      src="/relic-logo-wordmark-dark.svg"
      alt="Relic"
      width={LOGO_WIDTH}
      height={LOGO_HEIGHT}
      className={cn("h-6 w-auto sm:h-7 dark:invert", className)}
      priority
    />
  );
}
