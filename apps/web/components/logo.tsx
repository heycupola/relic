import { cn } from "@repo/ui/lib/utils";
import Image from "next/image";
import { SealMark } from "./seal-mark";

/** The lockup, in the proportions of `relic-lockup-*.svg`. Its halves part when a `group` is hovered. */
export function Logo({ className }: { className?: string }) {
  return (
    <span dir="ltr" className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <SealMark className="size-7" />
      <Image
        src="/relic-logo-wordmark-dark.svg"
        alt="Relic"
        width={62}
        height={23}
        className="h-[1.4375rem] w-auto dark:invert"
        priority
      />
    </span>
  );
}
