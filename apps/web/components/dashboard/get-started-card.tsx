"use client";

import { cn } from "@repo/ui/lib/utils";
import { ArrowUpRight, Check, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Installer } from "@/components/installer";
import { Trans, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL } from "@/lib/site";
import { focusRing, secondaryButton } from "@/lib/styles";
import { CommandLine, DashboardCard, RECOVERY_SECTION_ID } from "./primitives";

interface Step {
  keyword: string;
  title: string;
  description?: ReactNode;
  content?: ReactNode;
  done: boolean;
}

interface GetStartedCardProps {
  hasProject: boolean;
  hasSecrets: boolean;
  hasRecoveryCode: boolean;
  onDismiss: () => void;
}

export function GetStartedCard({
  hasProject,
  hasSecrets,
  hasRecoveryCode,
  onDismiss,
}: GetStartedCardProps) {
  const { t } = useI18n();
  // Projects can only be created from the CLI, so an existing project implies it is installed.
  const steps: Step[] = [
    {
      keyword: "account",
      title: t("dashboard.setup.account"),
      description: t("dashboard.setup.accountDescription"),
      done: true,
    },
    {
      keyword: "install",
      title: t("dashboard.setup.install"),
      content: <Installer place="dashboard" compact />,
      done: hasProject,
    },
    {
      keyword: "login",
      title: t("dashboard.setup.login"),
      description: (
        <Trans
          id="dashboard.setup.loginDescription"
          values={{
            command: (
              <code dir="ltr" className="font-mono text-foreground">
                relic
              </code>
            ),
            file: (
              <code dir="ltr" className="font-mono">
                .env
              </code>
            ),
          }}
        />
      ),
      content: <CommandLine command="relic login" />,
      done: hasProject,
    },
    {
      keyword: "recovery",
      title: t("unlockDevice.setupTitle"),
      description: t("unlockDevice.setupText"),
      content: (
        <Link
          href={`/dashboard/settings#${RECOVERY_SECTION_ID}`}
          className={`inline-flex min-h-11 items-center px-5 text-sm ${secondaryButton}`}
        >
          {t("unlockDevice.setupOpen")}
        </Link>
      ),
      done: hasRecoveryCode,
    },
    {
      keyword: "run",
      title: t("dashboard.setup.run"),
      description: t("dashboard.setup.runDescription"),
      content: (
        <div className="space-y-2">
          <CommandLine command="relic init" />
          <CommandLine command="relic run -e development -- npm run dev" />
        </div>
      ),
      done: hasSecrets,
    },
  ];
  const completed = steps.filter((s) => s.done).length;
  const current = Math.max(
    0,
    steps.findIndex((s) => !s.done),
  );
  const [picked, setPicked] = useState<number | null>(null);
  const selected = picked ?? current;
  const step = steps[selected]!;

  return (
    <DashboardCard
      title={t("dashboard.setup.title")}
      action={
        <>
          <span className="text-xs tabular-nums text-muted-foreground">
            <span dir="ltr" aria-hidden="true">
              {completed}/{steps.length}
            </span>
            <span className="sr-only">
              {t("dashboard.setup.progress", { completed, total: steps.length })}
            </span>
          </span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t("dashboard.setup.hide")}
            title={t("dashboard.setup.hide")}
            className={`-me-2 p-2 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground ${focusRing}`}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </>
      }
      footer={
        <a
          href={SITE_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("dashboard.setup.quickstartNewTab")}
          className={`inline-flex items-center gap-1 text-sm transition-colors hover:text-foreground ${focusRing}`}
        >
          {t("dashboard.setup.quickstart")}
          <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
        </a>
      }
      className="min-[120rem]:col-span-2"
      bodyClassName="grid grid-cols-1 p-0 sm:p-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
    >
      <ol className="grid divide-y divide-border border-b border-border md:border-e md:border-b-0">
        {steps.map((s, index) => {
          const isSelected = index === selected;
          return (
            <li key={s.keyword}>
              <button
                type="button"
                onClick={() => setPicked(index)}
                aria-current={isSelected ? "step" : undefined}
                aria-label={
                  s.done ? t("dashboard.setup.completedStep", { title: s.title }) : undefined
                }
                className={cn(
                  "flex size-full items-center gap-2.5 px-4 py-3 text-start text-sm transition-colors",
                  focusRing,
                  isSelected
                    ? "bg-electric-ink/5 font-medium text-ink"
                    : "text-foreground/70 hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center text-xs tabular-nums",
                    s.done && "text-ink",
                  )}
                  aria-hidden="true"
                >
                  {s.done ? <Check className="size-4" /> : index + 1}
                </span>
                {s.title}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="min-w-0 space-y-4 p-5 sm:p-6" aria-live="polite">
        <div className="space-y-1.5">
          <h3 className="text-base font-medium tracking-tight">{step.title}</h3>
          {step.description && (
            <p className="text-sm leading-relaxed text-pretty text-foreground/65">
              {step.description}
            </p>
          )}
        </div>
        {step.content}
      </div>
    </DashboardCard>
  );
}
