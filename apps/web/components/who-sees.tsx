"use client";

import { cn } from "@repo/ui/lib/utils";
import { type KeyboardEvent, useId, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { AGENTS_PATH, SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { CipherText } from "./cipher-text";
import { RailSection } from "./section-wrapper";

const KEYS = ["DATABASE_URL", "STRIPE_SECRET_KEY", "REDIS_URL"] as const;

interface Viewer {
  title: MessageKey;
  description: MessageKey;
  values: readonly [string, string, string];
  result: string;
  /** Plaintext is the only state drawn in the foreground color. */
  readable?: boolean;
}

const VIEWERS: readonly Viewer[] = [
  {
    title: "home.seesDevice",
    description: "home.trustDevice",
    values: ["postgres://app@localhost:5432/shop", "sk_test_example", "redis://localhost:6379"],
    result: "relic run -e development -- npm test",
    readable: true,
  },
  {
    title: "home.agentsCheck",
    description: "home.agentsCheckText",
    values: ["exists", "exists", "missing"],
    result: '{ "ok": false, "checked": 3, "missing": ["REDIS_URL"] }',
  },
  {
    title: "home.agentsReview",
    description: "home.agentsReviewText",
    values: ["hidden", "hidden", "hidden"],
    result: '{ "exitCode": 0 }',
  },
  {
    title: "home.seesServer",
    description: "home.trustServer",
    values: ["p7Qw0Zk2mX9vRt4LbN8s…", "Yc3HfA61uJe5GdTq0oPw…", "9sVxK2nBzL7iMr8EaC4h…"],
    result: "AES-256-GCM",
  },
];

export function WhoSees() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const viewer = VIEWERS[selected]!;

  const navigate = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = VIEWERS.length - 1;
    const next = {
      ArrowRight: selected === last ? 0 : selected + 1,
      ArrowLeft: selected === 0 ? last : selected - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSelected(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <RailSection
      id="trust"
      label={t("home.sees")}
      lead={t("home.trustLead")}
      aside={
        <>
          <ArrowLink href={AGENTS_PATH}>{t("home.agentsSetup")}</ArrowLink>
          <ArrowLink href={`${SITE_DOCS_URL}/security/whitepaper`}>
            {t("home.trustPaper")}
          </ArrowLink>
          <ArrowLink href={SITE_GITHUB_URL}>{t("home.trustGithub")}</ArrowLink>
        </>
      }
    >
      <div
        id="agents"
        role="tablist"
        aria-label={t("home.sees")}
        className="grid scroll-mt-16 grid-cols-2 gap-px border-b border-border bg-border md:grid-cols-4"
      >
        {VIEWERS.map(({ title }, index) => (
          <button
            key={title}
            id={`${id}-${index}`}
            type="button"
            role="tab"
            aria-selected={selected === index}
            aria-controls={`${id}-panel`}
            tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)}
            onKeyDown={navigate}
            className="relative min-h-14 bg-background px-5 py-3 text-start text-sm font-medium text-foreground/60 transition-colors after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:origin-left after:scale-x-0 after:bg-foreground after:transition-transform after:duration-300 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:text-foreground aria-selected:after:scale-x-100 sm:px-8 md:px-5 rtl:after:origin-right"
          >
            {t(title)}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}`}>
        <dl lang="en-US" dir="ltr" className="divide-y divide-border font-mono text-sm">
          {KEYS.map((key, index) => (
            <div
              key={key}
              className="grid gap-1 px-5 py-4 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-6 sm:px-8 sm:py-5"
            >
              <dt>{key}</dt>
              <dd
                className={cn(
                  "min-w-0 truncate transition-colors",
                  viewer.readable ? "text-foreground/75" : "text-ink",
                )}
              >
                <CipherText text={viewer.values[index]!} />
              </dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-4 border-t border-border bg-muted/30 px-5 py-6 sm:px-8">
          <code
            lang="en-US"
            dir="ltr"
            className="font-mono text-xs leading-6 wrap-anywhere text-foreground/65"
          >
            <CipherText text={viewer.result} />
          </code>
          <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/80 max-md:min-h-[4.5rem] md:max-w-xl">
            {t(viewer.description)}
          </p>
        </div>
      </div>
      <p className="max-w-2xl border-t border-border px-5 py-5 text-sm leading-relaxed text-pretty text-foreground/60 sm:px-8 md:max-w-none">
        {t("home.agentsNote")} {t("home.trustSource")}
      </p>
    </RailSection>
  );
}
