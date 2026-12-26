"use client";

import { Moon, Sun } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useContext } from "react";
import { useI18n } from "@/lib/i18n";
import { toggleTheme } from "@/lib/theme";
import { HeroTransition } from "./hero-art/transition";
import { LocaleLink } from "./locale-link";

const control =
  "group grid size-11 shrink-0 place-items-center text-foreground/65 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground";

function switchTheme() {
  if (
    document.startViewTransition &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    document.startViewTransition(toggleTheme);
  } else {
    toggleTheme();
  }
}

export function ViewControls({ themeOnly = false }: { themeOnly?: boolean }) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={themeOnly ? t("common.theme") : t("common.controls")}
      className="flex divide-x divide-border border border-border"
    >
      <button type="button" onClick={switchTheme} className={control} title={t("common.theme")}>
        <span className="dark:hidden">
          <Sun aria-hidden="true" className="size-4 transition-transform group-hover:rotate-45" />
          <span className="sr-only">{t("common.themeDark")}</span>
        </span>
        <span className="hidden dark:block">
          <Moon aria-hidden="true" className="size-4 transition-transform group-hover:-rotate-12" />
          <span className="sr-only">{t("common.themeLight")}</span>
        </span>
      </button>
      {!themeOnly && <MarkdownSwitch />}
    </div>
  );
}

/** Hidden on the narrowest phones, where longer sign-in labels need the space. The footer links to it too. */
function MarkdownSwitch() {
  const router = useRouter();
  const transition = useContext(HeroTransition);
  const { t } = useI18n();
  const markdown = usePathname() === "/llms";
  const label = markdown ? t("common.showWebsite") : t("common.showMarkdown");

  return (
    <LocaleLink
      href={markdown ? "/" : "/index.md"}
      prefetch={false}
      onNavigate={(event) => {
        // Keep a real Markdown URL for crawlers, new tabs, and copy-link.
        if (markdown) return;
        event.preventDefault();
        const openReader = () => router.push("/llms");
        if (transition?.current?.(openReader)) router.prefetch("/llms");
        else openReader();
      }}
      title={label}
      aria-label={label}
      data-active={markdown}
      className={`${control} max-[23.4rem]:hidden data-[active=true]:bg-muted/70 data-[active=true]:text-foreground`}
    >
      <svg viewBox="0 0 20 20" className="size-[18px]" aria-hidden="true" fill="currentColor">
        <path
          d="M4 3h3v6H4zm9 0h3v6h-3z"
          className="origin-[50%_30%] transition-transform group-active:scale-y-25"
        />
        <path
          d="M2 12h2v1.5h2V15h8v-1.5h2V12h2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="square"
        />
      </svg>
    </LocaleLink>
  );
}
