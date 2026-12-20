import { EXTRA_COLLABORATOR_PRICE_USD, PRO_COLLABORATORS_PER_PROJECT } from "./plans";

export { SITE_DESCRIPTION, SITE_SLOGAN, SITE_TITLE } from "./site-copy";

export const SITE_NAME = "Relic";
export const SITE_BRAND_NAME = "Relic";
export const SITE_URL = "https://withrelic.com";
export const SITE_AUTHOR = "Cupola";
export const SITE_AUTHOR_URL = "https://cupo.la";
export const SITE_TWITTER_HANDLE = "@heycupola";
export const SITE_GITHUB_URL = "https://github.com/heycupola/relic";
export const SITE_RELEASES_URL = `${SITE_GITHUB_URL}/releases`;
export const SITE_DOCS_URL = "https://docs.withrelic.com";
export const SITE_X_URL = "https://x.com/heycupola";
export const SITE_DISCORD_URL = "https://discord.gg/2vNRzRMY6K";
export const SITE_STATUS_URL = "https://status.withrelic.com";
export const ENTERPRISE_URL =
  process.env.NEXT_PUBLIC_ENTERPRISE_URL || "https://form.typeform.com/to/JJ4KTKd7";
export const BLOG_PATH = "/blog";
export const CHANGELOG_PATH = "/changelog";
export const BLOG_TITLE = "Blog";
export const BLOG_DESCRIPTION =
  "Product notes, design decisions, and technical writing about building Relic.";
export const CHANGELOG_TITLE = "Changelog";
export const CHANGELOG_DESCRIPTION =
  "Release notes, product improvements, and shipping updates from Relic.";
export const BLOG_FEED_PATH = "/blog/rss.xml";
export const CHANGELOG_FEED_PATH = "/changelog/rss.xml";
export const SITE_KEYWORDS = [
  "secret manager",
  "secrets management",
  "end-to-end encrypted secrets",
  "client-side encryption",
  "zero-knowledge",
  "encryption",
  "environment variables",
  "dotenv alternative",
  "no .env files",
  "MCP server",
  "AI agent secrets",
  "Cursor secrets",
  "Claude Code secrets",
  "Vercel env sync",
  "Cloudflare Workers secrets",
  "Doppler alternative",
  "Infisical alternative",
  "dotenvx alternative",
  "CLI",
  "TUI",
  "CI/CD",
  "OIDC",
  "AES-256",
  "Argon2id",
  "dotenv",
] as const;
export const PUBLIC_SITE_ROUTES = [
  "/",
  BLOG_PATH,
  CHANGELOG_PATH,
  "/privacy-policy",
  "/terms-of-service",
  "/dpa",
] as const;
export const SITE_FAQS = [
  {
    question: "Can Relic read my secrets?",
    answer:
      "No. Relic encrypts values on your device before syncing them. The server can see key names, but it only stores encrypted values.",
  },
  {
    question: "Can I import my existing .env files?",
    answer:
      "Yes. Paste your .env into the terminal editor or run relic import. You can also import from JSON, Doppler, Infisical, Vercel, or 1Password.",
  },
  {
    question: "What can my AI agent see?",
    answer:
      "Relic’s MCP server lists key names, not values. It can run commands with secrets injected and tries to redact values from the output. Redaction is best effort, so only run commands you trust.",
  },
  {
    question: "How is this different from a .env file?",
    answer:
      "A .env file leaves plaintext values in your project. With relic run, your app reads the same environment variables, but Relic decrypts them locally and passes them to the process in memory.",
  },
  {
    question: "Can I sync secrets to my deployment platform?",
    answer:
      "Yes. Use relic push to preview changes and send values directly from your machine to Vercel, Cloudflare Workers, GitHub Actions, or Fly.io.",
  },
  {
    question: "Can I share secrets with my team?",
    answer: `Yes. On Pro, invite teammates by email to share a project with end-to-end encryption. Each project includes ${PRO_COLLABORATORS_PER_PROJECT} collaborators. Additional collaborators cost $${EXTRA_COLLABORATOR_PRICE_USD} per month each.`,
  },
  {
    question: "Does Relic work in CI/CD?",
    answer:
      "Yes. Pro includes service accounts, OIDC trust policies, and API keys for GitHub Actions, GitLab CI, and other pipelines.",
  },
  {
    question: "Which operating systems and languages are supported?",
    answer:
      "Relic syncs encrypted values across macOS, Linux, and Windows. Any program that reads environment variables can use relic run, regardless of language.",
  },
] as const;

export function getAbsoluteUrl(path = "/"): string {
  return new URL(path, SITE_URL).toString();
}
