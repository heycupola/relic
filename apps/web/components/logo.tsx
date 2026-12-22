import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";

/** The Relic mark with its name. */
export function Logo({ className }: { className?: string }) {
  return (
    <Image
      src="/relic-logo-wordmark-dark.svg"
      alt="Relic"
      width={390}
      height={104}
      className={cn("h-6 w-auto sm:h-7 dark:invert", className)}
      priority
    />
  );
}
