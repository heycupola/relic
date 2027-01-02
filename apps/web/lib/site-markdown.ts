import {
  EXTRA_PROJECT_PRICE_USD,
  PRO_COLLABORATORS_PER_PROJECT,
  PRO_PRICE_LABEL,
  PRO_TRIAL_DAYS,
  PRO_YEARLY_PRICE_USD,
  TEAM_MIN_PEOPLE,
  TEAM_PRICE_PER_PERSON_USD,
  PRO_PROJECTS,
} from "./plans";
import {
  AGENT_EXAMPLE_URL,
  AGENT_GUIDE_URL,
  AGENT_SKILL_PATH,
  AGENTS_PATH,
  BLOG_FEED_PATH,
  BLOG_PATH,
  CHANGELOG_FEED_PATH,
  CHANGELOG_PATH,
  COMPARISON_PATH,
  CONTACT_PATH,
  DOWNLOAD_PATH,
  ENTERPRISE_PATH,
  getAbsoluteUrl,
  MAC_DOWNLOAD_PATH,
  SITE_CHROME_URL,
  SITE_DESCRIPTION,
  SITE_DOCS_URL,
  SITE_FAQS,
  SITE_GITHUB_URL,
  SITE_RELEASES_URL,
  SITE_URL,
} from "./site";
import { DESKTOP_INSTALL_COMMAND, INSTALL_METHODS, WORKFLOWS } from "./site-copy";

const resources = `- [Documentation](${SITE_DOCS_URL}/introduction)
- [CLI reference](${SITE_DOCS_URL}/guides/cli)
- [MCP tools and permissions](${SITE_DOCS_URL}/development/mcp)
- [Application profiles](${SITE_DOCS_URL}/guides/profiles)
- [Personal vault](${SITE_DOCS_URL}/guides/personal-vault)
- [Temporary access](${SITE_DOCS_URL}/guides/temporary-access)
- [Environment sharing](${SITE_DOCS_URL}/guides/environment-sharing)
- [Security model](${SITE_DOCS_URL}/configuration/security)
- [Team sharing](${SITE_DOCS_URL}/guides/project-collaboration)
- [Usage and retiring an app](${SITE_DOCS_URL}/guides/usage)
- [CI/CD](${SITE_DOCS_URL}/guides/ci-cd-integration)
- [Relic compared with Doppler, Infisical, 1Password, and dotenvx](${getAbsoluteUrl(COMPARISON_PATH)})
- [Source code](${SITE_GITHUB_URL})
- [Downloads](${getAbsoluteUrl(DOWNLOAD_PATH)}): The CLI, Mac app, and extensions.
- [Releases and binaries](${SITE_RELEASES_URL})
- [Changelog](${getAbsoluteUrl(CHANGELOG_PATH)})
- [Enterprise](${getAbsoluteUrl(ENTERPRISE_PATH)}): Dedicated and self-hosted deployments.
- [Contact](${getAbsoluteUrl(CONTACT_PATH)}): Sales, support, and security reports.
- [Blog](${getAbsoluteUrl(BLOG_PATH)})`;

export const LLMS_TXT = `# Relic

> ${SITE_DESCRIPTION}

## Overview

- [Relic in Markdown](${getAbsoluteUrl("/index.md")}): Installation, usage, pricing, and FAQ.
- [Website](${SITE_URL})

## Coding agents

- [Relic skill](${getAbsoluteUrl(AGENT_SKILL_PATH)}): Instructions for checking names and requesting approved runs.
- [MCP configuration](${getAbsoluteUrl(AGENTS_PATH)}): Choose a client and access mode.
- [Agent guide](${AGENT_GUIDE_URL}): Setup, trust boundaries, and shared terminals.
- [Claude Code plugin](${AGENT_GUIDE_URL}#install-the-claude-code-plugin): Check mode, the skill, and a hook that stops known reads of .env files.
- [Command limits](${AGENT_GUIDE_URL}#limit-what-a-command-gets): Temporary database roles and the redacted end of a failed run.
- [Example project](${AGENT_EXAMPLE_URL}): Test a configuration with fictional URLs.

## Resources

${resources}

## Updates

- [Release feed](${getAbsoluteUrl(CHANGELOG_FEED_PATH)})
- [Blog feed](${getAbsoluteUrl(BLOG_FEED_PATH)})
- [Public sitemap](${getAbsoluteUrl("/sitemap.xml")})
`;

export const INDEX_MARKDOWN = `# Relic

> ${SITE_DESCRIPTION}

[Relic homepage](${SITE_URL})

## Installation

Use curl on macOS or Linux, PowerShell on Windows, or a package manager.

${INSTALL_METHODS.map(({ name, command }) => `- ${name}: \`${command}\``).join("\n")}

## Quick start

Run these commands in your project directory:

\`\`\`sh
relic login
relic             # Create a project, a development environment, and a test key
relic init        # Link this directory to the project
relic run -e development -- echo ok
\`\`\`

## Clients

- CLI and terminal UI: install with curl, Homebrew, npm, Bun, or PowerShell. Prebuilt binaries are on [GitHub Releases](${SITE_RELEASES_URL}).
- VS Code and Cursor: [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=cupola.relic-vscode) and [Open VSX](https://open-vsx.org/extension/cupola/relic-vscode).
- Mac app: [download](${getAbsoluteUrl(MAC_DOWNLOAD_PATH)}) or \`${DESKTOP_INSTALL_COMMAND}\`. See the [desktop guide](${SITE_DOCS_URL}/guides/desktop-app).
- Chrome extension: [Chrome Web Store](${SITE_CHROME_URL}), then run \`relic browser install\`.
- Web vault: see the [web vault guide](${SITE_DOCS_URL}/guides/web-vault).

## How it works

${WORKFLOWS.map(({ command, title, description, docs }) => `- [${title}](${SITE_DOCS_URL}${docs}) (\`${command}\`): ${description}`).join("\n")}

## AI agents

Use the [Relic skill](${getAbsoluteUrl(AGENT_SKILL_PATH)}) with a [configured MCP client](${getAbsoluteUrl(AGENTS_PATH)}).
The operator starts the server inside a linked project and chooses the mode:

- \`relic mcp --mode check\`: call \`check-keys\` with names only, e.g. \`{"keys":["DATABASE_URL"]}\`. Report missing names and stop.
- \`relic mcp --mode review\`: also request \`run-with-secrets\` with an argument array and the exact key names. Each command needs local approval. Only the exit status, signal or timeout comes back, unless the project's policy allows the redacted end of a failed run.

In Claude Code, a [plugin](${AGENT_GUIDE_URL}#install-the-claude-code-plugin) adds check mode, the skill, and a hook that stops known reads of .env files. In \`relic.toml\`, \`[[agent.commands]]\` entries can give a command a [temporary database role](${AGENT_GUIDE_URL}#database-leases). Both need CLI 0.20.1 or later.

Both modes default to the development environment root. Check the available tools first. Never ask for values, open a .env file, or switch modes to bypass a refusal. If the CLI lacks \`--mode\`, upgrade it before connecting.

## Pricing

- Pro (${PRO_PRICE_LABEL}, or $${PRO_YEARLY_PRICE_USD}/year): for one person. ${PRO_PROJECTS} projects, then $${EXTRA_PROJECT_PRICE_USD}/month per extra project. Share each project with ${PRO_COLLABORATORS_PER_PROJECT} people. Includes service accounts, OIDC, API keys, protected environments, and key rotation. New customers start with a ${PRO_TRIAL_DAYS}-day trial that needs a card.
- Team ($${TEAM_PRICE_PER_PERSON_USD}/person/month, minimum ${TEAM_MIN_PEOPLE} people): everything in Pro, plus projects that belong to the organization, roles, SSO, and SCIM. Starts with a ${PRO_TRIAL_DAYS}-day trial that needs a card.
- Enterprise: a dedicated or self-hosted Relic, priced by quote. See ${getAbsoluteUrl(ENTERPRISE_PATH)}.

## FAQ

${SITE_FAQS.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}

## Resources

${resources}
`;
