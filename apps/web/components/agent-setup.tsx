"use client";

import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { AGENT_MODES, agentSetup, MCP_CLIENTS, type McpClient } from "@/lib/agent-setup";
import { Trans, useI18n, type MessageKey } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { AGENT_EXAMPLE_URL } from "@/lib/site";
import { focusRing, rowActionButton } from "@/lib/styles";
import { CodeBlock } from "./code-block";
import { CommandTokens } from "./command-tokens";
import { Select } from "./select";

type Mode = (typeof AGENT_MODES)[number];

const MODE_COPY = {
  check: { title: "agents.check", description: "agents.checkDescription" },
  review: { title: "agents.review", description: "agents.reviewDescription" },
} as const satisfies Record<Mode["id"], { title: MessageKey; description: MessageKey }>;

function hintKey(client: McpClient): MessageKey {
  switch (client) {
    case "Claude Code":
      return "agents.claudeHint";
    case "OpenCode":
      return "agents.openCodeHint";
    case "Codex":
      return "agents.codexHint";
    default:
      return "agents.jsonHint";
  }
}

function ExamplePrompt({ mode }: { mode: Mode }) {
  const { t } = useI18n();
  const { state, copy } = useCopyToClipboard();
  return (
    <section className="border-b border-border">
      <div className="site-container grid gap-5 py-8 md:grid-cols-[1fr_1.65fr] md:gap-12 md:py-11">
        <div>
          <h2 className="site-heading">{t("agents.try")}</h2>
          <a
            href={AGENT_EXAMPLE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-foreground/70 transition-colors hover:text-foreground ${focusRing}`}
          >
            {t("agents.example")} <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        </div>
        <div className="space-y-4">
          <blockquote
            lang="en-US"
            dir="ltr"
            className="bg-muted/50 px-5 py-4 leading-relaxed text-pretty"
          >
            {mode.prompt}
          </blockquote>
          <button
            type="button"
            className={`${rowActionButton} gap-2`}
            onClick={() => {
              trackWebEvent("web_agent_prompt_copied", { place: "agents", mode: mode.id });
              void copy(mode.prompt);
            }}
          >
            {state === "copied" ? (
              <Check aria-hidden="true" className="size-4" />
            ) : (
              <Copy aria-hidden="true" className="size-4" />
            )}
            <span aria-live="polite">
              {state === "copied"
                ? t("common.copied")
                : state === "failed"
                  ? t("agents.copyFailed")
                  : t("agents.copy")}
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function AgentSetup() {
  const { t } = useI18n();
  const [client, setClient] = useState<McpClient>(MCP_CLIENTS[0]);
  const [mode, setMode] = useState<Mode>(AGENT_MODES[0]);
  const setup = agentSetup(client, mode.id);

  return (
    <>
      <section aria-label={t("agents.setup")} className="border-b border-border">
        <div className="site-container grid gap-7 py-8 md:grid-cols-[1fr_1.65fr] md:gap-12 md:py-11">
          <div className="min-w-0">
            <fieldset>
              <legend className="site-heading mb-3">{t("agents.access")}</legend>
              {AGENT_MODES.map((option) => (
                <label key={option.id} className="group flex cursor-pointer items-start gap-3 py-3">
                  <input
                    type="radio"
                    name="agent-access"
                    checked={mode.id === option.id}
                    onChange={() => setMode(option)}
                    className={`mt-1 size-4 shrink-0 accent-electric-ink ${focusRing}`}
                  />
                  <span>
                    <span className="block font-medium transition-colors group-hover:text-ink">
                      {t(MODE_COPY[option.id].title)}
                    </span>
                    <span className="mt-1 block text-sm leading-relaxed text-pretty text-foreground/65">
                      {t(MODE_COPY[option.id].description)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="mt-3 space-y-3 border-t border-border pt-5 text-sm leading-relaxed text-pretty text-foreground/65">
              <p>
                <Trans
                  id="agents.prerequisites"
                  values={{
                    login: (
                      <code lang="en-US" dir="ltr">
                        <CommandTokens text="relic login" />
                      </code>
                    ),
                    init: (
                      <code lang="en-US" dir="ltr">
                        <CommandTokens text="relic init" />
                      </code>
                    ),
                    environment: (
                      <code lang="en-US" dir="ltr">
                        development
                      </code>
                    ),
                  }}
                />
              </p>
              {mode.id === "review" && <p>{t("agents.approval")}</p>}
            </div>
          </div>
          <div className="@container min-w-0">
            <div className="mb-4 flex items-center justify-between gap-4 @min-[410px]:hidden">
              <label htmlFor="mcp-client" className="text-sm font-medium">
                {t("agents.client")}
              </label>
              <Select
                id="mcp-client"
                value={client}
                onChange={(value) => setClient(value as McpClient)}
                options={MCP_CLIENTS.map((name) => ({ value: name, label: name }))}
                className="w-44"
              />
            </div>
            <fieldset className="mb-5 hidden min-w-0 flex-wrap gap-x-6 border-b border-border @min-[410px]:flex">
              <legend className="sr-only">{t("agents.client")}</legend>
              {MCP_CLIENTS.map((name) => (
                <label key={name} className="group relative">
                  <input
                    type="radio"
                    name="mcp-client"
                    className="peer absolute inset-0 size-full cursor-pointer appearance-none bg-transparent outline-none"
                    checked={client === name}
                    onChange={() => setClient(name)}
                  />
                  <span className="-mb-px inline-flex min-h-11 items-center border-b-2 border-transparent text-sm font-medium text-foreground/60 transition-colors group-hover:text-foreground peer-checked:border-current peer-checked:text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
                    {name}
                  </span>
                </label>
              ))}
            </fieldset>
            <CodeBlock
              key={`${client}-${mode.id}`}
              label={setup.label}
              wrap
              onCopy={() => trackWebEvent("web_agent_setup_copied", { client, mode: mode.id })}
            >
              <code lang="en-US" dir="ltr">
                {setup.code}
              </code>
            </CodeBlock>
            <p className="mt-4 text-sm leading-relaxed text-pretty text-foreground/65">
              {t(hintKey(client), { client })}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-foreground/65">
              <Trans
                id="agents.requires"
                values={{
                  mode: (
                    <code lang="en-US" dir="ltr">
                      <CommandTokens text="--mode" />
                    </code>
                  ),
                  help: (
                    <code lang="en-US" dir="ltr">
                      <CommandTokens text="relic mcp --help" />
                    </code>
                  ),
                }}
              />
            </p>
            <span className="sr-only" role="status">
              {t("agents.updated", { client, mode: t(MODE_COPY[mode.id].title) })}
            </span>
          </div>
        </div>
      </section>
      <ExamplePrompt key={mode.id} mode={mode} />
    </>
  );
}
