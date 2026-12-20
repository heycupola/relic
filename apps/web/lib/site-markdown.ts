import {
  ADD_ONS,
  FREE_PRICE_USD,
  FREE_PROJECTS,
  PRO_COLLABORATORS_PER_PROJECT,
  PRO_PRICE_LABEL,
  PRO_PROJECTS,
} from "./plans";
import {
  BLOG_PATH,
  CHANGELOG_PATH,
  getAbsoluteUrl,
  SITE_DESCRIPTION,
  SITE_DOCS_URL,
  SITE_FAQS,
  SITE_GITHUB_URL,
  SITE_RELEASES_URL,
  SITE_URL,
} from "./site";
import { INSTALL_METHODS, WORKFLOWS } from "./site-copy";

const resources = `- [Documentation](${SITE_DOCS_URL}/introduction)
- [CLI reference](${SITE_DOCS_URL}/guides/cli)
- [MCP setup](${SITE_DOCS_URL}/development/mcp)
- [Security model](${SITE_DOCS_URL}/configuration/security)
- [Team sharing](${SITE_DOCS_URL}/guides/project-collaboration)
- [CI/CD](${SITE_DOCS_URL}/guides/ci-cd-integration)
- [Source code](${SITE_GITHUB_URL})
- [Releases and binaries](${SITE_RELEASES_URL})
- [Changelog](${getAbsoluteUrl(CHANGELOG_PATH)})
- [Blog](${getAbsoluteUrl(BLOG_PATH)})`;

export const LLMS_TXT = `# Relic

> ${SITE_DESCRIPTION}

## Overview

- [Relic in Markdown](${getAbsoluteUrl("/index.md")}): Installation, usage, pricing, and FAQ.
- [Website](${SITE_URL})

## Resources

${resources}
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
relic init
relic             # Create a development environment and add secrets
relic run -e development -- echo ok
\`\`\`

## How it works

${WORKFLOWS.map(({ command, title, description, docs }) => `- [${title}](${SITE_DOCS_URL}${docs}) (\`${command}\`): ${description}`).join("\n")}

## AI agents

After signing in, configure your MCP client to run \`relic mcp\` over stdio.
For example, to add Relic to Claude Code in the current project:

\`\`\`sh
claude mcp add --scope project relic -- relic mcp
\`\`\`

Agents can list key names. Output redaction is best effort. Only run trusted commands.
See [MCP setup](${SITE_DOCS_URL}/development/mcp) for Cursor, Codex, Claude Code, and Zed.

## Pricing

- Free ($${FREE_PRICE_USD}/month): ${FREE_PROJECTS} project, local encryption, CLI, terminal editor, MCP, platform sync, and leak checks.
- Pro (${PRO_PRICE_LABEL}): ${PRO_PROJECTS} projects, ${PRO_COLLABORATORS_PER_PROJECT} collaborators per project, service accounts, OIDC, API keys, and audit logs.
- Pro add-ons: ${ADD_ONS.join("; ")}.

## FAQ

${SITE_FAQS.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}

## Resources

${resources}
`;
