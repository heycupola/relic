"use client";

import { cn } from "@repo/ui/lib/utils";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import styles from "./who-sees.module.css";

// Synthetic values. Each one is longer than its row at every width, so neither side of the line has
// an empty end. The key is in parts, which no real key is, so that nothing takes it for one. The
// second value of each pair has the shape of real ciphertext.
const SECRETS = [
  [
    "DATABASE_URL",
    "postgres://shop_app@db.internal.example:5432/shop?sslmode=verify-full&connect_timeout=10&application_name=checkout",
    "pTyGJMuHbEL31IeL2HPcHyGcFRl1SPnXNYvMIHa/2o76umfXfKm/r5kJP1VrT+1FJors/6ILi8IHn5kxsC7tVO/HbkQfyy/K",
  ],
  [
    "STRIPE_SECRET_KEY",
    "sk_test_example_4eC39HqLyjWDarjtT1.tmitEmx3GGHLmsTiBwXC.sViCE7hj8ikCrUXzEwxM.SudViBGsy8hErfABfPnY",
    "V5zjR3j1twdTKWTddB+XhkAS1voQG6yyzyN9zHYIa4UOrGNATMuDJawTgsu8PO+799nKSNrh9UCauSDmLhuVtcqcYezdZ/tD",
  ],
  [
    "REDIS_URL",
    "redis://cache.internal.example:6379/0?family=4&connectTimeout=10000&maxRetriesPerRequest=3&keyPrefix=shop:",
    "Dj8hYs5suKcNd8Zra9A9sKPxZ9W3qLy7zKUVQDT7S8sTQCBNR3YbDgbleph1QHt61QTC4XATWS8PHp9NHfYjFM5DI4pZj59f",
  ],
] as const;

/** One set of secrets under a line that the reader can drag: readable on the device, sealed on the server. */
export function WhoSees() {
  const { t, locale } = useI18n();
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
    <div ref={ref} className="flex min-w-0 flex-col border-border max-md:border-t md:border-s">
      <div
        lang="en-US"
        dir="ltr"
        data-dragging={dragging}
        className={cn(styles.seam, "relative overflow-hidden")}
        style={{ "--seam": `${seam}%` } as CSSProperties}
      >
        {/* Each side is named next to the line, and the names move with it. */}
        <div
          aria-hidden="true"
          className="relative h-11 border-b border-border text-[13px] font-medium"
        >
          <span lang={locale} dir="auto" className={cn(styles.device, "px-3")}>
            {t("home.seesDevice")}
          </span>
          <span lang={locale} dir="auto" className={cn(styles.server, "px-3 text-ink")}>
            {t("home.seesServer")}
          </span>
        </div>
        <dl className="divide-y divide-border font-mono text-[13px] sm:text-sm">
          {SECRETS.map(([name, value, sealed]) => (
            <div key={name} className="py-4">
              <dt className="px-5 text-xs text-foreground/60 sm:px-8">{name}</dt>
              <dd className="relative mt-1 h-6 leading-6 whitespace-pre">
                <span className="sr-only">{seam > 0 ? value : sealed}</span>
                <span
                  aria-hidden="true"
                  className={cn(styles.plain, "absolute inset-0 px-5 sm:px-8")}
                >
                  {value}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    styles.sealed,
                    "absolute inset-0 overflow-hidden px-5 text-ink sm:px-8",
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
