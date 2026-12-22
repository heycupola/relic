"use client";

import { cn } from "@repo/ui/lib/utils";
import { type CSSProperties, type KeyboardEvent, useId, useState } from "react";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { SITE_DOCS_URL, SITE_GITHUB_URL } from "@/lib/site";
import { ArrowLink } from "./arrow-link";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";
import styles from "./who-sees.module.css";

const SECRETS = [
  { key: "DATABASE_URL", value: "postgres://app@localhost:5432/shop" },
  { key: "STRIPE_SECRET_KEY", value: "sk_test_example_4eC39HqLyjWDarjtT1" },
  { key: "REDIS_URL", value: "redis://localhost:6379/0?family=4" },
] as const;

const CIPHERTEXT = [
  "p7Qw0Zk2mX9vRt4LbN8sYc3HfA61uJe5GdTq0oPw9sVxK2nBzL7iMr8E",
  "Yc3HfA61uJe5GdTq0oPwZk2mX9vRt4LbN8sV7iMr8EaC4hK2nBzLp7Qw",
  "9sVxK2nBzL7iMr8EaC4hQw0Zk2mX9vRtHfA61uJe5GdTq0oPwYc3bN8s",
] as const;

interface Viewer {
  title: MessageKey;
  description: MessageKey;
  /** What stands past the seam. */
  sealed: readonly [string, string, string];
  /** Where the seam rests, as a share of the value column. Everything before it is readable. */
  seam: number;
  result: string;
}

const VIEWERS: readonly Viewer[] = [
  {
    title: "home.seesDevice",
    description: "home.trustDevice",
    sealed: CIPHERTEXT,
    seam: 52,
    result: "relic run -e development -- npm test",
  },
  {
    title: "home.seesServer",
    description: "home.trustServer",
    sealed: CIPHERTEXT,
    seam: 0,
    result: "AES-256-GCM · Argon2id · RSA-OAEP",
  },
  {
    title: "home.agentsCheck",
    description: "home.agentsCheckText",
    sealed: ["exists", "exists", "missing"],
    seam: 0,
    result: '{ "ok": false, "checked": 3, "missing": ["REDIS_URL"] }',
  },
  {
    title: "home.agentsReview",
    description: "home.agentsReviewText",
    sealed: ["hidden", "hidden", "hidden"],
    seam: 0,
    result: '{ "exitCode": 0 }',
  },
];

export function WhoSees() {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const [seam, setSeam] = useState(VIEWERS[0]!.seam);
  const [dragging, setDragging] = useState(false);
  const viewer = VIEWERS[selected]!;

  const select = (index: number) => {
    setSelected(index);
    setSeam(VIEWERS[index]!.seam);
  };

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
    select(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <SectionWrapper id="trust" label={t("home.sees")} className="pt-24 lg:pt-36">
      <div className="site-container">
        <SectionHead
          title={t("home.sees")}
          lead={t("home.trustLead")}
          aside={
            <>
              <ArrowLink href={`${SITE_DOCS_URL}/security/whitepaper`}>
                {t("home.trustPaper")}
              </ArrowLink>
              <ArrowLink href={SITE_GITHUB_URL}>{t("home.trustGithub")}</ArrowLink>
            </>
          }
        />
      </div>
      <div className="mt-10 px-2 sm:px-3 lg:mt-14">
        <div className="dark stage stage-glow mx-auto max-w-[88rem]">
          <div
            role="tablist"
            aria-label={t("home.sees")}
            className="scrollbar-none flex gap-1 overflow-x-auto px-3 pt-3 sm:px-5 sm:pt-5"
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
                onClick={() => select(index)}
                onKeyDown={navigate}
                className="min-h-11 shrink-0 rounded-[0.625rem] px-4 text-[0.9375rem] text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-selected:bg-white/10 aria-selected:text-foreground aria-selected:shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]"
              >
                {t(title)}
              </button>
            ))}
          </div>
          <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${selected}`}>
            <div
              lang="en-US"
              dir="ltr"
              data-dragging={dragging}
              className={cn(styles.seam, "relative my-6 px-1 sm:px-6 md:px-10 lg:my-10")}
              style={{ "--seam": `${seam}%` } as CSSProperties}
            >
              <div className="relative">
                <dl className="font-mono text-[clamp(1rem,2.15vw,1.875rem)] tracking-[-0.02em]">
                  {SECRETS.map(({ key, value }, index) => (
                    <div
                      key={key}
                      className="grid gap-1 border-t border-white/[0.07] py-5 first:border-t-0 md:grid-cols-[36%_minmax(0,1fr)] md:gap-0 lg:py-8"
                    >
                      <dt className="ps-4 text-[0.8em] text-foreground/60 md:ps-0 md:text-[1em] md:text-foreground">
                        {key}
                      </dt>
                      <dd className="relative h-[1.5em] overflow-hidden whitespace-pre">
                        <span className="sr-only">
                          {viewer.seam > 0 ? value : viewer.sealed[index]}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            styles.readable,
                            "absolute inset-0 ps-4 text-plain md:ps-6",
                          )}
                        >
                          {value}
                        </span>
                        <span
                          key={viewer.sealed[index]}
                          aria-hidden="true"
                          className={cn(
                            styles.sealed,
                            "site-enter absolute inset-0 ps-4 text-[var(--brand-violet-400)] md:ps-6",
                          )}
                        >
                          {viewer.sealed[index]}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className={styles.track}>
                  <div aria-hidden="true" className={styles.light} />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={seam}
                    aria-label={t("home.sees")}
                    aria-valuetext={`${seam}%`}
                    onChange={(event) => setSeam(Number(event.target.value))}
                    onPointerDown={() => setDragging(true)}
                    onPointerUp={() => setDragging(false)}
                    onPointerCancel={() => setDragging(false)}
                    className={styles.range}
                  />
                </div>
              </div>
            </div>
            <div className="grid gap-x-10 gap-y-3 border-t border-white/[0.07] bg-black/20 px-5 py-6 sm:px-10 md:grid-cols-[36%_minmax(0,1fr)] md:gap-x-0 lg:py-8">
              <code
                lang="en-US"
                dir="ltr"
                className="font-mono text-[13px] leading-6 wrap-anywhere text-foreground/65 md:pe-10"
              >
                {viewer.result}
              </code>
              <p className="max-w-2xl text-base leading-relaxed text-pretty text-foreground/85 max-md:min-h-[4.5rem] md:ps-6 lg:text-lg lg:leading-relaxed">
                {t(viewer.description)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </SectionWrapper>
  );
}
