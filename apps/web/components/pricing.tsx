"use client";

import { api } from "@repo/backend";
import { cn } from "@repo/ui/lib/utils";
import { useConvexAuth, useQuery } from "convex/react";
import { ArrowUpRight, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { DotSpinner } from "@/components/dot-spinner";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useProOffer } from "@/hooks/useProOffer";
import { useI18n } from "@/lib/i18n";
import {
  type BillingInterval,
  EXTRA_COLLABORATOR_PRICE_USD,
  EXTRA_PROJECT_PRICE_USD,
  getTeamMonthlyPrice,
  getTeamSeats,
  PRO_TRIAL_DAYS,
  planFeatureText,
  TEAM_MIN_PEOPLE,
  TEAM_PRICE_PER_PERSON_USD,
} from "@/lib/plans";
import { ENTERPRISE_PATH, SITE_DOCS_URL } from "@/lib/site";
import { primaryButton, secondaryButton } from "@/lib/styles";
import { BillingIntervalPicker } from "./billing-interval";
import { useReducedMotion } from "./dots";
import styles from "./pricing.module.css";
import { SectionHead } from "./section-head";
import { SectionWrapper } from "./section-wrapper";

const TEAM_PATH = "/dashboard/organization";
const LIMITS_URL = `${SITE_DOCS_URL}/guides/project-collaboration#limits`;

/** How many projects or people a scale can count. */
const SCALE_MAX = 20;
/** The time between two cells when a scale fills for the first time. */
const FILL_STEP_MS = 45;
/** How far a finger moves along a scale before it counts as a drag. */
const TOUCH_SLOP_PX = 8;

// Pro has its own number for these two. Team has everything else on the list of Pro too.
const PRO_ONLY = new Set(["sharing", "projects"]);

// An amount reads left to right in every language, also inside a sentence that does not.
const money = (amount: number) => `\u2066$${Number(amount.toFixed(2))}\u2069`;

// A row that is a link from edge to edge. Its ring stays inside the lines around it.
const rowLink =
  "transition-colors hover:bg-muted/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground";

interface ScaleProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** How many of them the price of the plan covers. */
  included: number;
  /** What the count comes to, for a screen reader. */
  valueText: string;
  /** What the dark cells are. */
  covered: string;
  /** What each cell after them costs. */
  added: string;
}

/**
 * A row of cells to count on. A press or a drag picks a cell, and the arrow keys move by one. What
 * the plan covers is dark, and what is paid for on top of it has the colour of the sum above.
 */
function Scale({ label, value, onChange, included, valueText, covered, added }: ScaleProps) {
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const still = useReducedMotion();
  // The scale is empty until it has been on screen. Its cells then fill one after the other.
  const [seen, setSeen] = useState(false);
  const [settled, setSettled] = useState(false);
  // The cell under a mouse, so the row answers before it is pressed.
  const [hovered, setHovered] = useState(0);
  // A press gives the range the focus without asking for its ring. The first key brings it back.
  const [pressed, setPressed] = useState(false);
  // Where a finger came down, for as long as it may still be scrolling the page.
  const touch = useRef<number | null>(null);
  const shown = seen || still;

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setSeen(true);
      },
      { threshold: 1 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The cells fill in turn only the first time. After that they follow the pointer at once.
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setSettled(true), SCALE_MAX * FILL_STEP_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  const pick = (next: number) => {
    setSeen(true);
    setSettled(true);
    onChange(next);
  };

  const cellAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const along = (event.clientX - box.left) / box.width;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    return Math.min(SCALE_MAX, Math.max(1, Math.ceil((rtl ? 1 - along : along) * SCALE_MAX)));
  };

  const filled = shown ? value : 0;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-medium">{label}</span>
        <span aria-hidden="true" className="font-mono tabular-nums">
          {value}
        </span>
      </div>
      <div
        ref={strip}
        className="group relative mt-1 flex h-11 cursor-ew-resize touch-pan-y items-center select-none"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          // The range keeps the focus, so the arrow keys go on from the cell that was pressed.
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          setPressed(true);
          input.current?.focus({ preventScroll: true });
          // A finger picks a cell when it lifts or moves along the row, and not on its way down the page.
          if (event.pointerType === "touch") touch.current = event.clientX;
          else pick(cellAt(event));
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
            if (event.pointerType === "mouse") setHovered(cellAt(event));
            return;
          }
          if (touch.current !== null) {
            if (Math.abs(event.clientX - touch.current) < TOUCH_SLOP_PX) return;
            touch.current = null;
          }
          pick(cellAt(event));
        }}
        onPointerUp={(event) => {
          if (touch.current === null) return;
          touch.current = null;
          pick(cellAt(event));
        }}
        onPointerCancel={() => {
          touch.current = null;
        }}
        onPointerLeave={() => setHovered(0)}
      >
        <div aria-hidden="true" className="flex h-8 w-full gap-px border border-border bg-border">
          {Array.from({ length: SCALE_MAX }, (_, index) => {
            const cell = index + 1;
            return (
              <span
                key={cell}
                style={{ transitionDelay: settled ? undefined : `${index * FILL_STEP_MS}ms` }}
                className={cn(
                  "relative flex flex-1 items-center justify-center gap-[3px] transition-colors duration-150 motion-reduce:delay-0!",
                  cell > filled
                    ? cell <= hovered
                      ? styles.near
                      : cell <= included
                        ? styles.covered
                        : "bg-background"
                    : cell > included
                      ? "bg-electric-ink"
                      : "bg-foreground",
                  cell === value &&
                    !pressed &&
                    "group-has-focus-visible:z-10 group-has-focus-visible:outline-2 group-has-focus-visible:outline-offset-2 group-has-focus-visible:outline-foreground",
                )}
              >
                {/* The last cell is the handle, with the two lines of the one in "How it works". */}
                {cell === filled && (
                  <>
                    <span className="h-3 w-px bg-background" />
                    <span className="h-3 w-px bg-background" />
                  </>
                )}
              </span>
            );
          })}
        </div>
        <input
          ref={input}
          type="range"
          min={1}
          max={SCALE_MAX}
          value={value}
          aria-label={label}
          aria-valuetext={valueText}
          onChange={(event) => pick(Number(event.target.value))}
          onKeyDown={() => setPressed(false)}
          onBlur={() => setPressed(false)}
          className="pointer-events-none absolute inset-0 size-full opacity-0"
        />
      </div>
      {/* The two lines say what the two colours of the cells stand for. */}
      <ul className="mt-1 space-y-1 text-sm text-pretty text-foreground/65 tabular-nums">
        {[covered, added].map((text, index) => (
          <li key={text} className="flex items-baseline gap-2.5">
            <span
              aria-hidden="true"
              className={cn("size-2 shrink-0", index === 0 ? "bg-foreground" : "bg-electric-ink")}
            />
            {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface PlanHeadProps {
  id: string;
  name: string;
  amount: number;
  period: string;
  /** How the amount adds up, where that says more than the amount does. */
  base?: string;
  /** What comes on top of it, in the colour of the cells it is counted on. */
  extra?: string;
}

function PlanHead({ id, name, amount, period, base, extra }: PlanHeadProps) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 id={id} className="text-xl font-medium tracking-tight">
        {name}
      </h3>
      <div className="text-end">
        <p className="flex items-baseline justify-end gap-1.5">
          <span className="text-[2.75rem] leading-none font-medium tracking-[-0.04em] tabular-nums">
            {money(amount)}
          </span>
          <span className="text-sm text-foreground/60">{period}</span>
        </p>
        {/* The sum keeps its line when there is nothing to add up. */}
        <p className="mt-1.5 h-4 font-mono text-xs leading-4 text-foreground/60 tabular-nums">
          {base}
          {extra && (
            <>
              {" + "}
              <span className="text-ink">{extra}</span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

/** One of several texts in the same place. It has the room of the longest, so a change moves nothing. */
function Stack({ texts, shown }: { texts: string[]; shown: number }) {
  return (
    <p className="grid">
      {texts.map((text, index) => (
        <span
          // Two of the texts can be the same, and their places never change.
          key={index}
          aria-hidden={index !== shown}
          className={cn("col-start-1 row-start-1", index !== shown && "invisible")}
        >
          {text}
        </span>
      ))}
    </p>
  );
}

export function Pricing() {
  const { t } = useI18n();
  const router = useRouter();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const userData = useQuery(api.user.getCurrentUser, isAuthenticated ? {} : "skip");
  const checkout = useProCheckout();
  const offer = useProOffer();

  const includedProjects = offer.limits.includedProjects;
  const [projects, setProjects] = useState(includedProjects);
  const [people, setPeople] = useState(TEAM_MIN_PEOPLE);

  const hasPro = userData?.hasPro ?? false;
  const period = t("plans.period");
  const monthly = (amount: number) => t("plans.monthly", { price: money(amount) });
  const yearly = (amount: number) => t("plans.yearly", { price: money(amount) });

  // Pro: the plan, and each project beyond the ones it includes. A year is shown by the month.
  const extraProjects = Math.max(0, projects - includedProjects);
  const yearPrice = offer.interval === "year" ? offer.prices.year : null;
  const proBase = yearPrice == null ? offer.prices.month : yearPrice / 12;
  const proTotal = proBase + extraProjects * EXTRA_PROJECT_PRICE_USD;
  const proExtra =
    extraProjects > 0
      ? `${extraProjects} × ${yearPrice == null ? money(EXTRA_PROJECT_PRICE_USD) : monthly(EXTRA_PROJECT_PRICE_USD)}`
      : undefined;
  const proBaseText =
    yearPrice == null ? (proExtra ? money(proBase) : undefined) : yearly(yearPrice);

  // Team: every person costs the same, and never fewer than the minimum are paid for.
  const teamTotal = getTeamMonthlyPrice(people);
  const teamSum = `${getTeamSeats(people)} × ${money(TEAM_PRICE_PER_PERSON_USD)}`;

  const trialNote = (plan: string, price: string, days = PRO_TRIAL_DAYS) =>
    t("plans.trialNote", { plan, days, price });
  const intervals: BillingInterval[] = offer.hasYearly ? ["month", "year"] : ["month"];

  const handleProClick = async () => {
    if (isLoading || hasPro) return;
    if (!isAuthenticated) {
      const upgradePath = `/dashboard?action=upgrade&billing=${offer.interval}`;
      router.push(`/login?returnUrl=${encodeURIComponent(upgradePath)}`);
      return;
    }
    if ((await checkout.startCheckout(offer.interval)) === "already_pro") router.push("/dashboard");
  };

  const handleTeamClick = () => {
    if (isLoading) return;
    router.push(isAuthenticated ? TEAM_PATH : `/login?returnUrl=${encodeURIComponent(TEAM_PATH)}`);
  };

  const proButtonText = (() => {
    if (isLoading) return t("common.loading");
    if (checkout.isPending) return t("settings.checkout.redirectingToCheckout");
    if (hasPro) return t("plans.current");
    return offer.action;
  })();

  const inBoth = [
    t("plans.encryption"),
    t("plans.extension"),
    t("plans.mcp"),
    t("plans.sync"),
    t("plans.guard"),
    ...offer.proFeatures.filter(({ id }) => !PRO_ONLY.has(id)).map(planFeatureText),
    t("plans.history"),
  ];
  const half = Math.ceil(inBoth.length / 2);

  return (
    <SectionWrapper label={t("common.pricing")} id="pricing">
      <div className="site-container">
        <SectionHead title={t("common.pricing")} lead={t("plans.lead")}>
          <BillingIntervalPicker offer={offer} showSaving />
        </SectionHead>
      </div>
      <div className="mx-auto w-full max-w-5xl divide-y divide-border border-t border-border">
        {/* The cards share their rows, so the scales and the buttons line up whatever the text above them. */}
        <div className="grid divide-y divide-border md:grid-cols-2 md:grid-rows-[auto_auto_auto_1fr_auto] md:divide-x md:divide-y-0">
          <article
            aria-labelledby="plan-pro"
            className="grid gap-6 px-5 py-7 sm:p-8 md:row-span-5 md:grid-rows-subgrid lg:ps-12"
          >
            <PlanHead
              id="plan-pro"
              name="Pro"
              amount={proTotal}
              period={period}
              base={proBaseText}
              extra={proExtra}
            />
            <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
              {t("plans.proFor", { count: offer.limits.includedSharesPerProject })}
            </p>
            <Scale
              label={t("settings.plan.projects")}
              value={projects}
              onChange={setProjects}
              included={includedProjects}
              valueText={`${projects}, ${monthly(proTotal)}`}
              covered={t("plans.included", { count: includedProjects })}
              added={t("plans.projectExtra", { price: money(EXTRA_PROJECT_PRICE_USD) })}
            />
            <div className="space-y-1 text-sm text-pretty text-foreground/60 tabular-nums">
              {offer.limits.canPurchaseShares && (
                <p>{t("plans.personExtra", { price: money(EXTRA_COLLABORATOR_PRICE_USD) })}</p>
              )}
              {!hasPro && offer.trialDays > 0 && (
                <Stack
                  texts={intervals.map((interval) =>
                    trialNote(
                      "Pro",
                      interval === "year"
                        ? yearly(offer.prices.year ?? 0)
                        : monthly(offer.prices.month),
                      offer.trialDays,
                    ),
                  )}
                  shown={intervals.indexOf(offer.interval)}
                />
              )}
              {checkout.error && (
                <p role="alert" className="text-red-700 dark:text-red-400">
                  {checkout.error}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleProClick()}
              disabled={isLoading || hasPro || checkout.isPending}
              aria-busy={checkout.isPending}
              className={`h-11 text-sm ${primaryButton}`}
            >
              {checkout.isPending && <DotSpinner shape="atom" inline />}
              {proButtonText}
            </button>
          </article>
          <article
            aria-labelledby="plan-team"
            className="grid gap-6 px-5 py-7 sm:p-8 md:row-span-5 md:grid-rows-subgrid lg:pe-12"
          >
            <PlanHead
              id="plan-team"
              name="Team"
              amount={teamTotal}
              period={period}
              base={teamSum}
            />
            <p className="text-[0.9375rem] leading-relaxed text-pretty text-foreground/75">
              {t("org.planOffer")}
            </p>
            <Scale
              label={t("team.members")}
              value={people}
              onChange={setPeople}
              included={TEAM_MIN_PEOPLE}
              valueText={`${people}, ${monthly(teamTotal)}`}
              covered={t("plans.teamMinimum", { count: TEAM_MIN_PEOPLE })}
              added={`${money(TEAM_PRICE_PER_PERSON_USD)} ${t("plans.perPerson")}`}
            />
            <div className="text-sm text-pretty text-foreground/60 tabular-nums">
              {/* The longest note has the room, so the note of a larger team breaks no new line. */}
              <Stack
                texts={[
                  trialNote("Team", monthly(teamTotal)),
                  trialNote("Team", monthly(getTeamMonthlyPrice(SCALE_MAX))),
                ]}
                shown={0}
              />
            </div>
            <button
              type="button"
              onClick={handleTeamClick}
              disabled={isLoading}
              className={`h-11 text-sm font-medium ${secondaryButton}`}
            >
              {isLoading ? t("common.loading") : t("plans.teamStart")}
            </button>
          </article>
        </div>
        <a
          href={LIMITS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={`group flex items-center justify-between gap-x-5 px-5 py-5 text-sm text-foreground/65 sm:gap-x-8 sm:px-8 lg:px-12 ${rowLink}`}
        >
          <span className="min-w-0 text-pretty">{t("plans.leave")}</span>
          {/* A narrow screen has room for the arrow alone, as in the row of Enterprise. */}
          <span className="inline-flex shrink-0 items-center gap-1.5 transition-colors group-hover:text-foreground">
            <span className="max-sm:sr-only">{t("home.clientsDocs")}</span>
            <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
          </span>
        </a>
        {/* The two lists start where the text of the two cards starts. */}
        <div className="grid gap-y-3 py-7 text-sm text-foreground/75 md:grid-cols-2">
          <h3 className="px-5 pb-1 text-base font-medium text-foreground sm:px-8 md:col-span-2 lg:px-12">
            {t("plans.both")}
          </h3>
          {[inBoth.slice(0, half), inBoth.slice(half)].map((features, column) => (
            <ul
              key={features[0]}
              className={cn("space-y-3 px-5 sm:px-8", column === 0 ? "lg:ps-12" : "lg:pe-12")}
            >
              {features.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden="true" />
                  {feature}
                </li>
              ))}
            </ul>
          ))}
        </div>
        <Link
          href={ENTERPRISE_PATH}
          className={`group grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-1 px-5 py-5 sm:px-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_auto] md:gap-x-12 lg:px-12 ${rowLink}`}
        >
          <h3 className="font-medium">{t("common.enterprise")}</h3>
          <p className="col-start-1 text-[0.9375rem] leading-relaxed text-pretty text-foreground/70 md:col-start-2">
            {t("enterprise.description")}
          </p>
          <ArrowUpRight
            className="col-start-2 row-start-1 mt-1 size-4 text-foreground/50 transition-colors group-hover:text-foreground md:col-start-3 rtl:-scale-x-100"
            aria-hidden="true"
          />
        </Link>
      </div>
    </SectionWrapper>
  );
}
