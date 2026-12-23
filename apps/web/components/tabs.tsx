"use client";

import { cn } from "@repo/ui/lib/utils";
import type { KeyboardEvent, ReactNode } from "react";

interface TabsProps {
  /** Each tab gets `${id}-${index}`, and all of them control `${id}-panel`. */
  id: string;
  label: string;
  tabs: readonly ReactNode[];
  selected: number;
  onSelect: (index: number) => void;
  className?: string;
  tabClassName?: string;
}

/** The tab that a key moves to, or `undefined` for any other key. */
export function tabFromKey(key: string, selected: number, count: number): number | undefined {
  switch (key) {
    case "ArrowRight":
      return (selected + 1) % count;
    case "ArrowLeft":
      return (selected + count - 1) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
  }
}

/** A row of tabs. The arrow keys, Home and End move between them. */
export function Tabs({ id, label, tabs, selected, onSelect, className, tabClassName }: TabsProps) {
  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabFromKey(event.key, selected, tabs.length);
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <div role="tablist" aria-label={label} className={cn("flex", className)}>
      {tabs.map((tab, index) => (
        <button
          key={index}
          id={`${id}-${index}`}
          type="button"
          role="tab"
          aria-selected={selected === index}
          aria-controls={`${id}-panel`}
          tabIndex={selected === index ? 0 : -1}
          onClick={() => onSelect(index)}
          onKeyDown={navigate}
          className={cn(
            "min-h-12 text-sm font-medium text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:text-foreground",
            tabClassName,
          )}
        >
          {tab}
        </button>
      ))}
    </div>
  );
}
