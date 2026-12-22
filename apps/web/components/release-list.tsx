"use client";

import { ArrowUpRight, ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ChangelogEntry } from "@/lib/content";
import { Trans, useI18n } from "@/lib/i18n";
import { matchingExcerpt } from "@/lib/release-text";
import { focusRing } from "@/lib/styles";
import { contentDateFormatter } from "./content-hero";
import { CopyCommand } from "./copy-command";
import { HashAwareDetails } from "./hash-aware-details";

type Release = Pick<
  ChangelogEntry,
  | "slug"
  | "version"
  | "formattedDate"
  | "isoDate"
  | "deprecated"
  | "href"
  | "description"
  | "searchText"
>;

type LocalizedRelease = Release & { localizedDate: string };

function ReleaseRow({ entry, latest }: { entry: LocalizedRelease; latest?: boolean }) {
  return (
    <li id={entry.slug} className="scroll-mt-24">
      <Link
        href={entry.href}
        className={`group grid gap-x-16 gap-y-3 rounded-lg py-7 lg:grid-cols-[15rem_minmax(0,1fr)] lg:py-8 xl:gap-x-24 ${focusRing}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 lg:flex-col lg:justify-start">
          <h3 className="flex flex-wrap items-center gap-2 font-display text-2xl leading-none tracking-[-0.03em] transition-colors [font-weight:480] group-hover:text-ink">
            <bdi dir="ltr">{entry.version}</bdi>
            {latest && (
              <span className="rounded-md bg-electric-ink/10 px-2 py-1 font-sans text-xs font-medium tracking-normal text-ink">
                <Trans id="editorial.latest" />
              </span>
            )}
          </h3>
          <time dateTime={entry.isoDate} className="block text-sm text-foreground/60">
            {entry.localizedDate}
          </time>
        </div>
        <div className="flex items-start justify-between gap-6">
          <p
            lang="en-US"
            dir="ltr"
            className="max-w-2xl min-w-0 leading-relaxed text-pretty wrap-anywhere text-foreground/75"
          >
            {entry.description}
          </p>
          <ArrowUpRight
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-foreground/55 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
          />
        </div>
      </Link>
    </li>
  );
}

export function ReleaseList({ entries }: { entries: Release[] }) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const releases = useMemo(() => {
    const formatter = contentDateFormatter(locale);
    return entries.map((entry) => ({
      ...entry,
      localizedDate: formatter.format(new Date(entry.isoDate)),
    }));
  }, [entries, locale]);
  const search = query.trim().toLowerCase();
  const dateSearch = query.trim().toLocaleLowerCase(locale);
  const latest = entries.find((entry) => !entry.deprecated);
  const matches = releases.flatMap((entry) => {
    const { version, description, formattedDate, localizedDate, searchText } = entry;
    if (
      !search ||
      `${version} ${description} ${formattedDate}`.toLowerCase().includes(search) ||
      localizedDate.toLocaleLowerCase(locale).includes(dateSearch)
    ) {
      return [entry];
    }
    const excerpt = matchingExcerpt(searchText, search);
    return excerpt ? [{ ...entry, description: excerpt }] : [];
  });
  const supported = matches.filter((entry) => !entry.deprecated);
  const archived = matches.filter((entry) => entry.deprecated);
  const archiveList = (
    <ol className="divide-y divide-border border-t border-border">
      {archived.map((entry) => (
        <ReleaseRow key={entry.slug} entry={entry} />
      ))}
    </ol>
  );
  return (
    <>
      <h2 className="sr-only">{t("editorial.releaseHistory")}</h2>
      <div className="grid gap-3 pb-8 md:grid-cols-[minmax(0,1fr)_20rem]">
        <label className="flex min-h-13 min-w-0 items-center gap-3 rounded-xl border border-input bg-card px-4 text-sm transition-colors focus-within:border-foreground">
          <Search aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />
          <input
            type="search"
            dir="auto"
            aria-label={t("editorial.searchReleasesLabel")}
            placeholder={t("editorial.searchReleases")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-foreground/55 sm:text-sm"
          />
        </label>
        <CopyCommand command="relic upgrade" compact />
      </div>
      <output className="sr-only" aria-live="polite">
        {search && t("editorial.releasesFound", { count: matches.length.toLocaleString(locale) })}
      </output>
      {matches.length === 0 && (
        <div className="py-12 text-center">
          <p className="text-foreground/70">{t("editorial.noMatchingReleases")}</p>
          <button
            type="button"
            onClick={() => setQuery("")}
            className={`inline-flex min-h-11 items-center py-3 text-sm text-ink hover:underline ${focusRing}`}
          >
            {t("editorial.clearSearch")}
          </button>
        </div>
      )}
      <ol className="divide-y divide-border border-t border-border">
        {supported.map((entry) => (
          <ReleaseRow entry={entry} key={entry.slug} latest={latest?.slug === entry.slug} />
        ))}
      </ol>
      {archived.length > 0 &&
        (search ? (
          <section className="border-t border-border">
            <h2 className="py-6 text-sm font-medium">{t("editorial.deprecatedReleases")}</h2>
            {archiveList}
          </section>
        ) : (
          <HashAwareDetails
            className="group/archive border-t border-border"
            summary={
              <summary
                className={`flex cursor-pointer list-none items-center justify-between gap-4 rounded-lg py-6 text-sm text-foreground/70 transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden ${focusRing}`}
              >
                {t("editorial.deprecatedReleasesCount", {
                  count: archived.length.toLocaleString(locale),
                })}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 transition-transform group-open/archive:rotate-180"
                />
              </summary>
            }
          >
            {archiveList}
          </HashAwareDetails>
        ))}
    </>
  );
}
