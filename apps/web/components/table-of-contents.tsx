"use client";

import { cn } from "@repo/ui/lib/utils";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { MdxHeading } from "@/lib/mdx";
import { focusRing } from "@/lib/styles";

const ACTIVE_OFFSET_PX = 120;

export function TableOfContents({ headings }: { headings: MdxHeading[] }) {
  const { t } = useI18n();
  const [activeId, setActiveId] = useState<string | undefined>(headings[0]?.id);
  const mobile = useRef<HTMLDetailsElement>(null);
  const desktop = useRef<HTMLElement>(null);

  useEffect(() => {
    const elements = headings
      .map((heading) => document.getElementById(heading.id))
      .filter((element): element is HTMLElement => element !== null);
    if (elements.length === 0) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      let current = elements[0]!.id;
      for (const element of elements) {
        if (element.getBoundingClientRect().top - ACTIVE_OFFSET_PX > 0) break;
        current = element.id;
      }
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setActiveId(atBottom ? elements[elements.length - 1]!.id : current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [headings]);

  useEffect(() => {
    const nav = desktop.current;
    const link = nav?.querySelector<HTMLElement>('a[aria-current="location"]');
    if (!nav || !link || !nav.clientHeight) return;
    const bounds = nav.getBoundingClientRect();
    const current = link.getBoundingClientRect();
    if (current.top < bounds.top) nav.scrollTop -= bounds.top - current.top;
    if (current.bottom > bounds.bottom) nav.scrollTop += current.bottom - bounds.bottom;
  }, [activeId]);

  if (headings.length === 0) return null;

  const label = t("editorial.onThisPage");
  const links = (
    <ol className="space-y-0.5 border-s border-border">
      {headings.map((heading) => {
        const isActive = heading.id === activeId;
        return (
          <li key={heading.id}>
            <a
              href={`#${heading.id}`}
              aria-current={isActive ? "location" : undefined}
              onClick={() => {
                if (mobile.current) mobile.current.open = false;
              }}
              className={cn(
                "-ms-px flex min-h-11 items-center border-s py-1.5 pe-2 text-sm leading-snug text-pretty transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground",
                heading.level === 3 ? "ps-7" : "ps-4",
                isActive
                  ? "border-current font-medium text-ink"
                  : "border-transparent text-foreground/65 hover:text-foreground",
              )}
            >
              <bdi lang="en-US" dir="ltr">
                {heading.text}
              </bdi>
            </a>
          </li>
        );
      })}
    </ol>
  );

  return (
    <aside className="min-w-0 lg:col-start-2 lg:row-start-1">
      <details ref={mobile} className="group border-b border-border lg:hidden">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center justify-between py-4 text-sm font-medium [&::-webkit-details-marker]:hidden ${focusRing}`}
        >
          {label}
          <ChevronDown
            className="size-4 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <nav className="pb-5" aria-label={label}>
          {links}
        </nav>
      </details>
      <div className="sticky top-28 hidden lg:block">
        <h2 className="mb-4 text-sm font-medium">{label}</h2>
        <nav
          ref={desktop}
          aria-label={label}
          className="max-h-[calc(100dvh-11rem)] overflow-y-auto overscroll-contain [scrollbar-width:thin]"
        >
          {links}
        </nav>
      </div>
    </aside>
  );
}
