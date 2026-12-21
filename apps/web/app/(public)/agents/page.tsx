import { ArrowUpRight, FileText } from "lucide-react";
import { AgentSetup } from "@/components/agent-setup";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbs, pageMetadata, publisher } from "@/lib/content-seo";
import {
  AGENT_GUIDE_URL,
  AGENT_SKILL_PATH,
  AGENTS_PATH,
  getAbsoluteUrl,
  ogImagePath,
} from "@/lib/site";
import { AGENTS_DESCRIPTION, AGENTS_TITLE, AGENTS_UPDATED } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";

const imagePath = ogImagePath("agents");
const title = "Relic for AI coding agents — MCP setup";

export const metadata = pageMetadata({
  path: AGENTS_PATH,
  title,
  description: AGENTS_DESCRIPTION,
  imagePath,
});

const page = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  name: title,
  description: AGENTS_DESCRIPTION,
  url: getAbsoluteUrl(AGENTS_PATH),
  inLanguage: "en-US",
  dateModified: AGENTS_UPDATED,
  image: getAbsoluteUrl(imagePath),
  publisher,
};

export default function AgentsPage() {
  return (
    <ContentPageShell>
      <JsonLd data={[page, breadcrumbs({ name: AGENTS_TITLE, path: AGENTS_PATH })]} />
      <ContentHero
        title={AGENTS_TITLE}
        artwork="keycap"
        description="Your tests need a database URL. Your agent can find out if it’s missing without asking you to paste it into chat."
        links={[
          {
            href: AGENT_GUIDE_URL,
            label: "Setup guide",
            external: true,
            icon: <ArrowUpRight aria-hidden="true" className="size-4" />,
          },
          {
            href: AGENT_SKILL_PATH,
            label: "Agent skill",
            icon: <FileText aria-hidden="true" className="size-4" />,
          },
        ]}
      />
      <AgentSetup />
      <section className="border-b border-border">
        <div className="site-container grid gap-3 py-8 md:grid-cols-[1fr_1.65fr] md:gap-12 md:py-11">
          <h2 className="site-heading">Away from your desk?</h2>
          <p className="leading-relaxed text-pretty text-foreground/70">
            Follow a coding session on your phone with{" "}
            <a
              href="https://wrapper.sh"
              target="_blank"
              rel="noopener noreferrer"
              className={`text-foreground underline decoration-electric-ink/60 underline-offset-4 hover:text-ink ${focusRing}`}
            >
              Wrapper
            </a>
            . Use check mode when sharing. Paired devices can see what the terminal prints, so keep
            sign-in and secret management in a separate, private terminal.
          </p>
        </div>
      </section>
    </ContentPageShell>
  );
}
