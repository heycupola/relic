export const HERO_LINES = ["Secrets for your code,", "not your prompts."] as const;
export const SITE_SLOGAN = HERO_LINES.join(" ");
export const SITE_DESCRIPTION =
  "Relic is an end-to-end encrypted secret manager. Share values with your team and let coding agents run tests with your approval.";
export const SITE_TITLE = "Relic — Open-source secret manager for developers and AI agents";

// Change with the artwork, template or static copy to refresh both the edge and link previews.
export const OG_VERSION = "11";

export const AGENTS_TITLE = "Coding agents";
export const AGENTS_DESCRIPTION =
  "Connect your coding agent to Relic over MCP. Check for missing keys or approve a command and return just its exit status.";
export const AGENTS_UPDATED = "2026-12-30";
export const DOWNLOAD_TITLE = "Download Relic";
export const DOWNLOAD_DESCRIPTION =
  "Install the Relic CLI on macOS, Linux, or Windows, and get the Mac app and the VS Code, Cursor, and Chrome extensions.";
export const DOWNLOAD_UPDATED = "2026-12-27";
export const ENTERPRISE_TITLE = "Relic for organizations";
export const ENTERPRISE_DESCRIPTION =
  "Run Relic on a dedicated instance, in your own cloud, or on your own servers, with end-to-end encryption, SSO, SCIM, and audit logs.";
export const ENTERPRISE_UPDATED = "2026-12-23";
export const CONTACT_TITLE = "Contact";
export const CONTACT_DESCRIPTION =
  "Contact Relic about sales, support, or a security issue, and see how to report a vulnerability privately.";
export const CONTACT_UPDATED = "2026-12-27";
export const BLOG_DESCRIPTION =
  "Engineering notes on encryption, developer tools, and running AI agents with secrets.";
export const CHANGELOG_DESCRIPTION =
  "New features, fixes, and upgrade notes for the Relic CLI, terminal UI, and MCP server.";

export const LEGAL_PAGES = {
  "privacy-policy": {
    title: "Privacy Policy",
    label: "Privacy",
    description:
      "How Relic handles your account information, encrypted data, cookies, and privacy rights.",
    updated: "2027-01-02",
  },
  "terms-of-service": {
    title: "Terms of Service",
    label: "Terms",
    description:
      "The terms for using Relic, including account security, acceptable use, subscriptions, and cancellation.",
    updated: "2026-03-08",
  },
  dpa: {
    title: "Data Processing Agreement",
    label: "DPA",
    description:
      "Relic’s data processing agreement covers personal data, sub-processors, security measures, and data subject requests.",
    updated: "2026-03-08",
  },
} as const;

export type LegalSlug = keyof typeof LEGAL_PAGES;

export const INSTALL_METHODS = [
  { name: "curl", command: "curl -fsSL https://withrelic.com/install | bash" },
  { name: "brew", command: "brew install heycupola/tap/relic" },
  { name: "npm", command: "npm install -g relic" },
  { name: "bun", command: "bun add -g relic" },
  { name: "PowerShell", command: "irm https://withrelic.com/install.ps1 | iex" },
  {
    name: "Scoop",
    command:
      "scoop install https://raw.githubusercontent.com/heycupola/relic/main/scoop/relic.json",
  },
] as const;

export const DESKTOP_INSTALL_COMMAND = "brew install --cask heycupola/tap/relic-desktop";

export const WORKFLOWS = [
  {
    command: "relic",
    title: "Manage secrets",
    description:
      "Edit secrets in the terminal or the web vault. Relic encrypts values on your device.",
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
    title: "Connect an agent",
    description: "Choose what your coding agent can check and run.",
    docs: "/guides/coding-agents",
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
  {
    command: "relic access",
    title: "Protect production",
    description: "Require a second approval or a recorded reason before anyone reads production.",
    docs: "/guides/protected-environments",
  },
  {
    command: "relic rotate",
    title: "Rotate credentials",
    description: "Replace Stripe, AWS, and PostgreSQL credentials and revoke the old ones.",
    docs: "/guides/automatic-rotation",
  },
] as const;
