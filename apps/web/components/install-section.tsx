"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { detectInstallMethod, installMethodIndex } from "@/lib/install-method";
import { SITE_DOCS_URL } from "@/lib/site";
import { INSTALL_METHODS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { CopyCommand } from "./copy-command";
import { SectionWrapper } from "./section-wrapper";

interface InstallSectionProps {
  showWrapper?: boolean;
  compact?: boolean;
}

export function InstallSection({ showWrapper = true, compact = false }: InstallSectionProps) {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const userChosen = useRef(false);
  const method = selected == null ? null : INSTALL_METHODS[selected]!;

  useEffect(() => {
    if (userChosen.current) return;
    const uaData = "userAgentData" in navigator ? navigator.userAgentData : undefined;
    const detected = detectInstallMethod({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      uaPlatform:
        uaData && typeof uaData === "object" && "platform" in uaData
          ? String(uaData.platform)
          : undefined,
    });
    setSelected(installMethodIndex(INSTALL_METHODS, detected));
  }, []);

  const choose = (index: number) => {
    userChosen.current = true;
    setSelected(index);
  };

  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const count = INSTALL_METHODS.length;
    let next: number;
    const current = selected ?? 0;
    switch (event.key) {
      case "ArrowLeft":
        next = (current + count - 1) % count;
        break;
      case "ArrowRight":
        next = (current + 1) % count;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = count - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    choose(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  const installer = (
    <div className="@container min-w-0">
      <div
        role="tablist"
        aria-label={t("common.installMethods")}
        className={cn(
          "flex flex-wrap justify-start gap-x-1 overflow-visible font-mono text-xs",
          !compact && "@sm:gap-x-6 @sm:text-sm",
        )}
      >
        {INSTALL_METHODS.map(({ name }, index) => (
          <button
            key={name}
            id={`${id}-${index}`}
            type="button"
            role="tab"
            aria-selected={selected === index}
            aria-controls={`${id}-command`}
            tabIndex={selected === index || (selected == null && index === 0) ? 0 : -1}
            onKeyDown={navigate}
            onClick={() => choose(index)}
            className={cn(
              "relative -mb-px inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 border-transparent px-1.5 text-foreground/60 transition-colors hover:text-foreground aria-selected:border-current aria-selected:text-foreground",
              focusRing,
            )}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        id={`${id}-command`}
        role="tabpanel"
        aria-labelledby={selected == null ? undefined : `${id}-${selected}`}
        className="min-h-[4.25rem]"
      >
        {method && (
          <CopyCommand
            key={method.name}
            command={method.command}
            compact={compact}
            label={t("common.copyInstall")}
          />
        )}
      </div>
    </div>
  );

  if (!showWrapper) return installer;

  return (
    <SectionWrapper id="install" label={t("common.installation")}>
      <div className="site-container grid items-center gap-4 py-9 sm:py-12 md:grid-cols-[1fr_2fr] md:gap-10">
        <div className="flex items-center justify-between gap-2 md:block">
          <h2 className="site-heading">{t("common.install")}</h2>
          <a
            href={`${SITE_DOCS_URL}/introduction#installation`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground md:mt-2 ${focusRing}`}
          >
            {t("common.installGuide")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        {installer}
      </div>
    </SectionWrapper>
  );
}
