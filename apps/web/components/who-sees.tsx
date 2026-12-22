"use client";

import { cn } from "@repo/ui/lib/utils";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import styles from "./who-sees.module.css";

// Synthetic values. The second one of each pair has the shape of real ciphertext.
const SECRETS = [
  [
    "DATABASE_URL",
    "postgres://app@localhost:5432/shop",
    "pTyGJMuHbEL31IeL2HPcHyGcFRl1SPnXNYvMIHa/2o76umfXfKm/r5kJP1VrT+1FJors/6ILi8IHn5kxsC7tVO/HbkQfyy/K",
  ],
  [
    "STRIPE_SECRET_KEY",
    "sk_test_example_4eC39HqLyjWDarjtT1",
    "V5zjR3j1twdTKWTddB+XhkAS1voQG6yyzyN9zHYIa4UOrGNATMuDJawTgsu8PO+799nKSNrh9UCauSDmLhuVtcqcYezdZ/tD",
  ],
  [
    "REDIS_URL",
    "redis://localhost:6379/0?family=4",
    "Dj8hYs5suKcNd8Zra9A9sKPxZ9W3qLy7zKUVQDT7S8sTQCBNR3YbDgbleph1QHt61QTC4XATWS8PHp9NHfYjFM5DI4pZj59f",
  ],
] as const;

/** One set of secrets under a line that the reader can drag: readable on the device, sealed on the server. */
export function WhoSees() {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [seam, setSeam] = useState(100);
  const [dragging, setDragging] = useState(false);

  // The line closes over the values once, when they come into view.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setSeam((current) => (current === 100 ? 50 : current));
      },
      { threshold: 0.6 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="mx-auto w-full max-w-5xl border-t border-border">
      {/* The readable side stays on the left in every language, like the line below. */}
      <div dir="ltr" className="grid grid-cols-2 border-b border-border text-sm">
        {(["home.seesDevice", "home.seesServer"] as const).map((viewer, index) => (
          <button
            key={viewer}
            type="button"
            aria-pressed={index === 0 ? seam === 100 : seam === 0}
            onClick={() => setSeam(index === 0 ? 100 : 0)}
            className={cn(
              "min-h-12 px-5 font-medium text-foreground/60 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground aria-pressed:bg-muted/40 aria-pressed:text-foreground sm:px-8 lg:px-12",
              index === 0 ? "text-start" : "border-s border-border text-end",
            )}
          >
            {t(viewer)}
          </button>
        ))}
      </div>
      <div
        lang="en-US"
        dir="ltr"
        data-dragging={dragging}
        className={cn(styles.seam, "relative overflow-hidden")}
        style={{ "--seam": `${seam}%` } as CSSProperties}
      >
        <dl className="divide-y divide-border font-mono text-[13px] sm:text-xl">
          {SECRETS.map(([name, value, sealed]) => (
            <div key={name} className="py-5 sm:py-7">
              <dt className="px-5 text-xs text-foreground/60 sm:px-8 lg:px-12">{name}</dt>
              <dd className="relative mt-2 h-7 leading-7 whitespace-pre">
                <span className="sr-only">{seam > 0 ? value : sealed}</span>
                <span
                  aria-hidden="true"
                  className={cn(styles.plain, "absolute inset-0 px-5 sm:px-8 lg:px-12")}
                >
                  {value}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    styles.sealed,
                    "absolute inset-0 overflow-hidden px-5 text-ink sm:px-8 lg:px-12",
                  )}
                >
                  {sealed}
                </span>
              </dd>
            </div>
          ))}
        </dl>
        <div aria-hidden="true" className={styles.edge} />
        <input
          type="range"
          min={0}
          max={100}
          value={seam}
          aria-label={`${t("home.seesDevice")} / ${t("home.seesServer")}`}
          aria-valuetext={`${seam}%`}
          onChange={(event) => setSeam(Number(event.target.value))}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          className={styles.range}
        />
      </div>
    </div>
  );
}
