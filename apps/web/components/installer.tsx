"use client";

import { cn } from "@repo/ui/lib/utils";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { AGENT_INSTALL_PROMPT } from "@/lib/agent-setup";
import { useI18n } from "@/lib/i18n";
import { detectInstallMethod, installMethodIndex } from "@/lib/install-method";
import { trackWebEvent } from "@/lib/posthog";
import { INSTALL_METHODS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { CopyButton, CopyCommand } from "./copy-command";
import { tabFromKey, Tabs } from "./tabs";

/** The way to install that fits the reader's system, until they choose one themselves. */
function useInstallMethod() {
  const [selected, setSelected] = useState<number | null>(null);
  const userChosen = useRef(false);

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

  return { selected, method: selected == null ? null : INSTALL_METHODS[selected]!, choose };
}

interface MethodTabsProps {
  /** Each tab gets `${id}-${index}`, and all of them control `${id}-command`. */
  id: string;
  selected: number | null;
  onSelect: (index: number) => void;
  className?: string;
}

/** One tab for each way to install from a terminal. */
function MethodTabs({ id, selected, onSelect, className }: MethodTabsProps) {
  const { t } = useI18n();

  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabFromKey(event.key, selected ?? 0, INSTALL_METHODS.length);
    if (next === undefined) return;
    event.preventDefault();
    onSelect(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={t("common.installMethods")}
      className={cn("flex flex-wrap justify-start gap-x-1 font-mono text-xs", className)}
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
          onClick={() => onSelect(index)}
          className={cn(
            "relative -mb-px inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 border-transparent px-1.5 text-foreground/60 transition-colors hover:text-foreground aria-selected:border-current aria-selected:text-foreground",
            focusRing,
          )}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** Where on the site an installer stands. Analytics tells the copies apart by it. */
export type InstallPlace =
  | "hero"
  | "home"
  | "download"
  | "blog"
  | "changelog"
  | "onboarding"
  | "dashboard";

interface InstallerProps {
  place: InstallPlace;
  compact?: boolean;
}

/** The command that installs Relic, with a tab for each way to run it. */
export function Installer({ place, compact = false }: InstallerProps) {
  const { t } = useI18n();
  const id = useId();
  const { selected, method, choose } = useInstallMethod();

  return (
    <div className="@container min-w-0">
      <MethodTabs
        id={id}
        selected={selected}
        onSelect={choose}
        className={cn(!compact && "@sm:gap-x-6 @sm:text-sm")}
      />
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
            onCopy={() => trackWebEvent("web_install_copied", { method: method.name, place })}
          />
        )}
      </div>
    </div>
  );
}

// One way to install: what to copy, and the button that copies it.
const pane =
  "col-start-1 row-start-1 flex min-w-0 flex-col justify-between gap-x-8 gap-y-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5";

/**
 * The call to action of the home page: a request to hand to a coding agent, or a command for the
 * terminal. The request asks for setup only: signing in and typing values stay with the person.
 */
export function InstallPanel({ className }: { className?: string }) {
  const { t } = useI18n();
  const id = useId();
  const [by, setBy] = useState(0);
  const { selected, method, choose } = useInstallMethod();
  const prompt = useCopyToClipboard();
  const command = useCopyToClipboard();
  const copied = by === 0 ? prompt.state : command.state;

  return (
    <div id="install" className={cn("scroll-mt-24", className)}>
      <h2 className="mb-3 text-base font-medium">{t("common.install")}</h2>
      <div className="relative border border-foreground/20 bg-background">
        <Tabs
          id={`${id}-by`}
          label={t("common.install")}
          tabs={[t("home.installAgent"), t("editorial.terminal")]}
          selected={by}
          onSelect={setBy}
          className="border-b border-border"
          tabClassName="-mb-px border-b-2 border-transparent px-4 aria-selected:border-electric-ink sm:px-5"
        />
        {/* Both ways share one cell, so the page keeps its height. The one that is not shown takes no focus. */}
        <div
          id={`${id}-by-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-by-${by}`}
          className="grid bg-muted/30"
        >
          <div inert={by !== 0} className={cn(pane, by !== 0 && "invisible")}>
            <p
              lang="en-US"
              dir="ltr"
              className="min-w-0 flex-1 font-mono text-[13px] leading-6 text-pretty wrap-anywhere"
            >
              {AGENT_INSTALL_PROMPT}
            </p>
            <span className="shrink-0 self-end sm:self-center">
              <CopyButton
                state={prompt.state}
                onClick={() => {
                  trackWebEvent("web_agent_prompt_copied", { place: "hero" });
                  void prompt.copy(AGENT_INSTALL_PROMPT);
                }}
              >
                {t("agents.copy")}
              </CopyButton>
            </span>
          </div>
          <div inert={by !== 1} className={cn(pane, by !== 1 && "invisible")}>
            <div className="min-w-0 flex-1">
              {/* With room for it, the choice of command stands in the bar of tabs above. */}
              <MethodTabs
                id={id}
                selected={selected}
                onSelect={choose}
                className="-mt-2 flex-nowrap gap-x-0 overflow-x-auto [scrollbar-width:none] *:shrink-0 md:absolute md:end-5 md:top-0.5 md:mt-0 md:gap-x-3"
              />
              <div
                id={`${id}-command`}
                role="tabpanel"
                aria-labelledby={selected == null ? undefined : `${id}-${selected}`}
              >
                <code
                  lang="en-US"
                  dir="ltr"
                  className="block overflow-x-auto font-mono text-[13px] leading-6 whitespace-nowrap [scrollbar-width:none] max-md:pt-2 [&::-webkit-scrollbar]:hidden"
                >
                  <span aria-hidden="true" className="me-3 text-ink select-none">
                    $
                  </span>
                  {method?.command}
                </code>
              </div>
            </div>
            <span className="shrink-0 self-end sm:self-center">
              <CopyButton
                state={command.state}
                label={t("common.copyInstall")}
                onClick={() => {
                  if (!method) return;
                  trackWebEvent("web_install_copied", { method: method.name, place: "hero" });
                  void command.copy(method.command);
                }}
              >
                {t("common.copy")}
              </CopyButton>
            </span>
          </div>
        </div>
        <output
          aria-live="polite"
          className={
            copied === "failed"
              ? "block border-t border-border px-4 py-2 text-xs text-red-700 sm:px-5 dark:text-red-400"
              : "sr-only"
          }
        >
          {copied === "copied" && t("common.copiedCommand")}
          {copied === "failed" && (by === 0 ? t("agents.copyFailed") : t("common.copyManually"))}
        </output>
      </div>
    </div>
  );
}
