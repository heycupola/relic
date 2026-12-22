"use client";

import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useQuery } from "convex/react";
import { FolderKanban, type LucideIcon, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { Dialog } from "@/components/dialog";
import { useI18n } from "@/lib/i18n";

interface Page {
  href: string;
  label: string;
  icon: LucideIcon;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pages: readonly Page[];
  signedIn: boolean;
}

/** Jumps to a page or project by name. ⌘K or Ctrl K opens it anywhere in the dashboard. */
export function CommandPalette({ open, onOpenChange, pages, signedIn }: CommandPaletteProps) {
  const { t } = useI18n();

  useEffect(() => {
    const toggle = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      if (event.shiftKey || event.altKey) return;
      // Leave other dialogs alone; they may hold unsaved input.
      if (!open && document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      onOpenChange(!open);
    };
    document.addEventListener("keydown", toggle);
    return () => document.removeEventListener("keydown", toggle);
  }, [open, onOpenChange]);

  return (
    <Dialog open={open} onClose={() => onOpenChange(false)} label={t("dashboard.nav.jump")}>
      <Results pages={pages} signedIn={signedIn} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function Results({
  pages,
  signedIn,
  onClose,
}: Pick<CommandPaletteProps, "pages" | "signedIn"> & { onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const owned = useQuery(api.project.listUserProjects, signedIn ? {} : "skip");
  const shared = useQuery(
    api.projectShare.listActiveSharedProjectsForCurrentUser,
    signedIn ? {} : "skip",
  );

  const items = useMemo<Page[]>(() => {
    const projects = new Map<string, Page>();
    for (const project of owned?.projects ?? []) {
      if (project.status === "archived") continue;
      projects.set(project.id, {
        href: `/dashboard/projects/${project.id}`,
        label: project.name,
        icon: FolderKanban,
      });
    }
    for (const share of shared?.shares ?? []) {
      if (share.status !== "shared" || projects.has(share.projectId)) continue;
      projects.set(share.projectId, {
        href: `/dashboard/projects/${share.projectId}`,
        label: share.projectName,
        icon: FolderKanban,
      });
    }
    const q = query.trim().toLowerCase();
    return [...projects.values(), ...pages].filter((item) => item.label.toLowerCase().includes(q));
  }, [owned, shared, pages, query]);

  const index = Math.min(active, items.length - 1);

  const go = (item: Page | undefined) => {
    if (!item) return;
    onClose();
    router.push(item.href);
  };

  const navigate = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      go(items[index]);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || items.length === 0) return;
    event.preventDefault();
    const next = (index + step + items.length) % items.length;
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div>
      <label className="flex items-center gap-3 border-b border-border px-5">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">{t("dashboard.nav.jump")}</span>
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={items.length > 0 ? `${id}-${index}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={navigate}
          placeholder={t("dashboard.nav.jump")}
          className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
      </label>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={t("dashboard.nav.jump")}
        className="max-h-[min(22rem,60dvh)] overflow-y-auto p-2 empty:hidden"
      >
        {items.map(({ href, label, icon: Icon }, position) => (
          <li
            key={href}
            id={`${id}-${position}`}
            role="option"
            aria-selected={position === index}
            onPointerMove={() => setActive(position)}
            onClick={() => go(items[position])}
            className={cn(
              "flex min-h-11 cursor-pointer items-center gap-3 rounded-[0.625rem] px-3 text-[0.9375rem]",
              position === index && "bg-foreground/[0.07]",
            )}
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span dir="auto" className="truncate">
              {label}
            </span>
          </li>
        ))}
      </ul>
      <p role="status" className="px-5 py-8 text-center text-sm text-muted-foreground empty:hidden">
        {items.length === 0 ? t("dashboard.nav.nothing") : null}
      </p>
    </div>
  );
}
