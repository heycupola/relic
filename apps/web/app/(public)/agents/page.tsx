import { ArrowUpRight, FileText } from "lucide-react";
import { AgentSetup } from "@/components/agent-setup";
import { CodeBlock } from "@/components/code-block";
import { ContentHero } from "@/components/content-hero";
import { ContentPageShell } from "@/components/content-page-shell";
import { JsonLd } from "@/components/json-ld";
import { AGENT_MIN_VERSION, COMMAND_LIMITS, PLUGIN_INSTALL } from "@/lib/agent-setup";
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

const LIMITS = [
  {
    title: "agents.plugin",
    text: "agents.pluginText",
    values: { env: <Code>.env</Code> },
    label: "Claude Code",
    code: PLUGIN_INSTALL,
  },
  {
    title: "agents.limits",
    text: "agents.limitsText",
    values: { file: <Code>relic.toml</Code> },
    label: "relic.toml",
    code: COMMAND_LIMITS,
  },
] as const;

function Code({ children }: { children: string }) {
  return (
    <code lang="en-US" dir="ltr">
      {children}
    </code>
  );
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
      {LIMITS.map(({ title, text, values, label, code }) => (
        <section key={title} className="border-b border-border">
          <div className="site-container grid gap-5 py-8 md:grid-cols-[1fr_1.65fr] md:gap-12 md:py-11">
            <h2 className="site-heading">
              <Trans id={title} />
            </h2>
            <div className="min-w-0">
              <p className="mb-4 leading-relaxed text-pretty text-foreground/70">
                <Trans id={text} values={values} />
              </p>
              <CodeBlock label={label} wrap>
                <Code>{code}</Code>
              </CodeBlock>
              <p className="mt-4 text-sm leading-relaxed text-foreground/65">
                <Trans id="agents.minimum" values={{ version: AGENT_MIN_VERSION }} />
              </p>
            </div>
          </div>
        </section>
      ))}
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
