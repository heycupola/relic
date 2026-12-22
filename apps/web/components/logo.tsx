import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";

/** The wordmark, drawn from the brand assets in `public`. */
export function Logo({ className }: { className?: string }) {
  return (
    <Image
      src="/relic-logo-wordmark-dark.svg"
      alt="Relic"
      width={70}
      height={28}
      className={cn("h-6 w-auto sm:h-7 dark:invert", className)}
      priority
    />
  );
}
