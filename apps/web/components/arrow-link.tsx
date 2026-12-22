import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { focusRing } from "@/lib/styles";

interface ArrowLinkProps {
  href: string;
  children: ReactNode;
  className?: string;
}

/** Quiet text link. Links that leave the site point up and open in a new tab. */
export function ArrowLink({ href, children, className }: ArrowLinkProps) {
  const external = href.startsWith("https:");
  const Arrow = external ? ArrowUpRight : ArrowRight;

  return (
    <Link
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      className={cn(
        "group/link inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground lg:min-h-9",
        focusRing,
        className,
      )}
    >
      {children}
      <Arrow
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 transition-transform group-hover/link:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/link:-translate-x-0.5",
          external && "group-hover/link:-translate-y-0.5",
        )}
      />
    </Link>
  );
}
