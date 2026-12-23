"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight, Bot, type LucideIcon, SquareTerminal } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { AGENT_INSTALL_PROMPT, MCP_CLIENTS } from "@/lib/agent-setup";
import { Trans, useI18n } from "@/lib/i18n";
import { detectInstallMethod, installMethodIndex } from "@/lib/install-method";
import { AGENTS_PATH, SITE_DOCS_URL, SITE_RELEASES_URL } from "@/lib/site";
import { INSTALL_METHODS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { CopyButton, CopyCommand } from "./copy-command";
import { SectionWrapper } from "./section-wrapper";
import { tabFromKey, Tabs } from "./tabs";

interface InstallSectionProps {
  showWrapper?: boolean;
  compact?: boolean;
}

export function InstallSection({ showWrapper = true, compact = false }: InstallSectionProps) {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const userChosen = useRef(false);
  const [by, setBy] = useState(0);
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
    const next = tabFromKey(event.key, selected ?? 0, INSTALL_METHODS.length);
    if (next === undefined) return;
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
            prominent={showWrapper}
            label={t("common.copyInstall")}
          />
        )}
      </div>
    </div>
  );

  if (!showWrapper) return installer;

  return (
    <SectionWrapper id="install" label={t("common.installation")}>
      <div className="site-container grid gap-x-10 gap-y-4 py-9 sm:py-12 md:grid-cols-[1fr_2fr]">
        <div>
          <h2 className="site-heading">{t("common.install")}</h2>
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65">
            {t("home.installLead")}
          </p>
          <a
            href={`${SITE_DOCS_URL}/introduction#installation`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground md:mt-1 ${focusRing}`}
          >
            {t("common.installGuide")} <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <div className="min-w-0">
          <Tabs
            id={`${id}-by`}
            label={t("common.install")}
            tabs={[
              <InstallTab key="agent" Icon={Bot} label={t("home.installAgent")} />,
              <InstallTab key="terminal" Icon={SquareTerminal} label={t("editorial.terminal")} />,
            ]}
            selected={by}
            onSelect={setBy}
            className="border-b border-border"
            tabClassName="-mb-px border-b-2 border-transparent pe-6 aria-selected:border-electric-ink"
          />
          {/* Both ways share one cell, so the page keeps its height. */}
          <div
            id={`${id}-by-panel`}
            role="tabpanel"
            aria-labelledby={`${id}-by-${by}`}
            className="grid pt-3"
          >
            <div className={cn("col-start-1 row-start-1 min-w-0", by !== 1 && "invisible")}>
              {installer}
              <p className="text-sm leading-relaxed text-pretty text-foreground/65">
                <Trans
                  id="home.installNext"
                  values={{
                    login: <Command>relic login</Command>,
                    relic: <Command>relic</Command>,
                  }}
                />
              </p>
              <a
                href={SITE_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/65 transition-colors hover:text-foreground ${focusRing}`}
              >
                {t("home.clientCliLink")}
                <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </a>
            </div>
            <div className={cn("col-start-1 row-start-1 min-w-0 pt-2.5", by !== 0 && "invisible")}>
              <AgentPrompt />
            </div>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}

function Command({ children }: { children: string }) {
  return (
    <code
      lang="en-US"
      dir="ltr"
      className="font-mono text-[13px] whitespace-nowrap text-foreground"
    >
      {children}
    </code>
  );
}

function InstallTab({ Icon, label }: { Icon: LucideIcon; label: string }) {
  return (
    <span className="flex items-center gap-2">
      <Icon aria-hidden="true" className="size-4" />
      {label}
    </span>
  );
}

/** A request for a coding agent. It asks for setup only: signing in and typing values stay with the person. */
function AgentPrompt() {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();

  return (
    <div>
      {/* Like the box people type into, with the agents it was tried on and one button. */}
      <div className="border border-foreground/20 bg-muted/30">
        <p
          lang="en-US"
          dir="ltr"
          className="px-4 pt-4 pb-3 font-mono text-xs leading-5 wrap-anywhere sm:text-[13px] sm:leading-6"
        >
          {AGENT_INSTALL_PROMPT}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border py-1.5 ps-4 pe-1.5">
          <p lang="en-US" dir="ltr" className="py-1 text-xs leading-5 text-foreground/60">
            {MCP_CLIENTS.join(" · ")}
          </p>
          <span className="ms-auto">
            <CopyButton state={state} onClick={() => copy(AGENT_INSTALL_PROMPT)}>
              {t("agents.copy")}
            </CopyButton>
          </span>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-pretty text-foreground/65">
        {t("home.installAgentNote")}{" "}
        <Link
          href={AGENTS_PATH}
          className={`text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground ${focusRing}`}
        >
          {t("home.agentsSetup")}
        </Link>
      </p>
      <output
        aria-live="polite"
        className={
          state === "failed" ? "mt-2 block text-xs text-red-700 dark:text-red-400" : "sr-only"
        }
      >
        {state === "copied" && t("common.copiedCommand")}
        {state === "failed" && t("agents.copyFailed")}
      </output>
    </div>
  );
}
