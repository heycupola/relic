import {
  ArrowUpRight,
  Bot,
  CloudUpload,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
} from "lucide-react";
import Link from "next/link";
import { AGENTS_PATH, SITE_DOCS_URL } from "@/lib/site";
import { WORKFLOWS } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";
import { SectionWrapper } from "./section-wrapper";

const icons = {
  relic: KeyRound,
  "relic run": SquareTerminal,
  "relic mcp": Bot,
  "relic guard": ShieldCheck,
  "relic push": CloudUpload,
  "relic access": LockKeyhole,
  "relic rotate": RefreshCw,
};

export function Features() {
  return (
    <SectionWrapper label="Features" id="features">
      <div className="site-container py-12 sm:py-16">
        <h2 className="site-heading">How it works</h2>
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {WORKFLOWS.map(({ title, description, command, docs }) => {
            const Icon = icons[command];
            const setup = command === "relic mcp";
            return (
              <li key={command}>
                <Link
                  href={setup ? AGENTS_PATH : `${SITE_DOCS_URL}${docs}`}
                  target={setup ? undefined : "_blank"}
                  rel={setup ? undefined : "noopener noreferrer"}
                  className={`group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-5 md:grid-cols-[12rem_1fr_8rem_auto] md:gap-6 ${focusRing}`}
                >
                  <span className="flex items-center gap-3 font-medium">
                    <Icon className="size-[18px] text-ink" strokeWidth={1.7} aria-hidden="true" />
                    {title}
                  </span>
                  <span className="col-span-2 text-[0.9375rem] leading-relaxed text-pretty text-foreground/65 md:col-span-1">
                    {description}
                  </span>
                  <code className="col-start-1 font-mono text-sm text-foreground/75 transition-colors group-hover:text-foreground md:col-start-auto md:text-end">
                    {command}
                  </code>
                  <ArrowUpRight
                    className="col-start-2 row-start-1 size-4 text-foreground/50 transition-[color,translate] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground md:col-start-auto md:row-start-auto rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </SectionWrapper>
  );
}
