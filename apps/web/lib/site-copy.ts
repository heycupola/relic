export const SITE_SLOGAN = "End-to-end encrypted secrets for developers and AI agents";
export const SITE_DESCRIPTION =
  "Relic is an open-source, end-to-end encrypted secret manager. Share and inject environment variables without plaintext .env files.";
export const SITE_TITLE = `Relic - ${SITE_SLOGAN}`;

export const INSTALL_METHODS = [
  { name: "curl", command: "curl -fsSL https://withrelic.com/install | bash" },
  { name: "brew", command: "brew install heycupola/tap/relic" },
  { name: "npm", command: "npm install -g relic" },
  { name: "bun", command: "bun add -g relic" },
  { name: "PowerShell", command: "irm https://withrelic.com/install.ps1 | iex" },
] as const;

export const WORKFLOWS = [
  {
    command: "relic",
    title: "Manage secrets",
    description: "Edit secrets in the terminal. Relic encrypts values on your device.",
    docs: "/guides/tui",
  },
  {
    command: "relic run",
    title: "Run locally",
    description: "Inject environment variables without writing a .env file.",
    docs: "/guides/local-development",
  },
  {
    command: "relic mcp",
    title: "Work with agents",
    description: "Let agents list key names and run commands through MCP.",
    docs: "/development/mcp",
  },
  {
    command: "relic guard",
    title: "Protect commits",
    description: "Catch secrets and .env files before they reach Git.",
    docs: "/guides/leak-guard",
  },
  {
    command: "relic push",
    title: "Sync to production",
    description: "Preview and push changes to Vercel, Cloudflare, GitHub, or Fly.io.",
    docs: "/guides/platform-sync",
  },
] as const;
