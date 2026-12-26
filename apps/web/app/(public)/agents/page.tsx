import { ArrowUpRight, FileText } from "lucide-react";
import { AgentSetup } from "@/components/agent-setup";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { pageMetadata, pageSchema } from "@/lib/content-seo";
import { Trans } from "@/lib/i18n";
import { localizedPage } from "@/lib/localized-page";
import { AGENT_GUIDE_URL, AGENT_SKILL_PATH, AGENTS_PATH, ogImagePath } from "@/lib/site";
import { AGENTS_DESCRIPTION, AGENTS_TITLE, AGENTS_UPDATED } from "@/lib/site-copy";
import { focusRing } from "@/lib/styles";

const imagePath = ogImagePath("agents");

function getPage() {
  return localizedPage(
    {
      path: AGENTS_PATH,
      title: "Relic for AI coding agents — MCP setup",
      description: AGENTS_DESCRIPTION,
      name: AGENTS_TITLE,
    },
    { name: "agents.title", description: "agents.description" },
  );
}

export async function generateMetadata() {
  return pageMetadata({ ...(await getPage()), imagePath });
}

export default async function AgentsPage() {
  const page = await getPage();

  return (
    <ContentPageShell>
      <JsonLd data={pageSchema({ ...page, imagePath, updated: AGENTS_UPDATED })} />
      <ContentHero
        title={<Trans id="agents.title" />}
        artwork="keycap"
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
      <section className="border-b border-border">
        <div className="site-container grid gap-3 py-8 md:grid-cols-[1fr_1.65fr] md:gap-12 md:py-11">
          <h2 className="site-heading">
            <Trans id="agents.away" />
          </h2>
          <p className="leading-relaxed text-pretty text-foreground/70">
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
