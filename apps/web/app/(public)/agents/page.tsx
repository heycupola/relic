import { ArrowUpRight, FileText } from "lucide-react";
import { AgentSetup } from "@/components/agent-setup";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbs, pageMetadata, publisher } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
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
        title={<Trans id="agents.title" />}
        description={<Trans id="agents.description" />}
        links={[
          {
            href: AGENT_GUIDE_URL,
            label: <Trans id="agents.guide" />,
            external: true,
            icon: <ArrowUpRight aria-hidden="true" className="size-4" />,
          },
          {
            href: AGENT_SKILL_PATH,
            label: <Trans id="agents.skill" />,
            icon: <FileText aria-hidden="true" className="size-4" />,
          },
        ]}
      />
      <AgentSetup />
      <section className="site-container pt-24 pb-24 lg:pt-36 lg:pb-36">
        <div className="grid gap-x-16 gap-y-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:gap-x-24">
          <h2 className="site-heading">
            <Trans id="agents.away" />
          </h2>
          <p className="max-w-3xl text-lg leading-relaxed text-pretty text-foreground/70">
            <Trans
              id="agents.wrapper"
              values={{
                wrapper: (
                  <a
                    href="https://wrapper.sh"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`text-foreground underline decoration-electric-ink/60 underline-offset-4 hover:text-ink ${focusRing}`}
                  >
                    Wrapper
                  </a>
                ),
              }}
            />
          </p>
        </div>
      </section>
    </ContentPageShell>
  );
}
