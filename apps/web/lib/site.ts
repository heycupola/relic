import {
  GRACE_PERIOD_DAYS,
  PRO_COLLABORATORS_PER_PROJECT,
  TEAM_PRICE_PER_PERSON_USD,
} from "./plans";
import { LEGAL_PAGES, OG_VERSION } from "./site-copy";

export {
  BLOG_DESCRIPTION,
  CHANGELOG_DESCRIPTION,
  SITE_DESCRIPTION,
  SITE_SLOGAN,
  SITE_TITLE,
} from "./site-copy";

export const SITE_NAME = "Relic";
export const SITE_BRAND_NAME = "Relic";
export const SITE_URL = "https://withrelic.com";
export const SITE_AUTHOR = "Cupola";
export const SITE_AUTHOR_URL = "https://cupo.la";
export const SITE_TWITTER_HANDLE = "@heycupola";
export const SITE_GITHUB_URL = "https://github.com/heycupola/relic";
export const SITE_RELEASES_URL = `${SITE_GITHUB_URL}/releases`;
export const SITE_DOCS_URL = "https://docs.withrelic.com";
export const SITE_VSCODE_URL =
  "https://marketplace.visualstudio.com/items?itemName=cupola.relic-vscode";
export const SITE_OPENVSX_URL = "https://open-vsx.org/extension/cupola/relic-vscode";
export const SITE_CHROME_URL =
  "https://chromewebstore.google.com/detail/mbofjldndffjneofkdkelbgbcneijleb";
export const SITE_NPM_URL = "https://www.npmjs.com/package/relic";
/** Public profiles that identify Relic, for the Organization structured data. */
export const SITE_PROFILES = [
  SITE_GITHUB_URL,
  SITE_NPM_URL,
  SITE_VSCODE_URL,
  SITE_OPENVSX_URL,
  SITE_CHROME_URL,
];
export const COMPARISON_PATH = "/blog/relic-vs-doppler-infisical-1password-dotenvx";
export const AGENTS_PATH = "/agents";
export const AGENT_SKILL_PATH = "/skill.md";
export const AGENT_GUIDE_URL = `${SITE_DOCS_URL}/guides/coding-agents`;
export const AGENT_EXAMPLE_URL = `${SITE_GITHUB_URL}/tree/canary/examples/agent-handoff`;
export const SITE_X_URL = "https://x.com/heycupola";
export const SITE_DISCORD_URL = "https://discord.gg/2vNRzRMY6K";
export const SITE_STATUS_URL = "https://status.withrelic.com";
export const DOWNLOAD_PATH = "/download";
/** Redirects to the newest Mac app. */
export const MAC_DOWNLOAD_PATH = "/download/mac";
export const ENTERPRISE_PATH = "/enterprise";
export const ENTERPRISE_DOCS_URL = `${SITE_DOCS_URL}/enterprise`;
export const ENTERPRISE_FORM_URL =
  process.env.NEXT_PUBLIC_ENTERPRISE_URL || "https://form.typeform.com/to/JJ4KTKd7";
export const CONTACT_PATH = "/contact";
export const SUPPORT_EMAIL = "support@withrelic.com";
/** The address that SECURITY.md gives for vulnerability reports. */
export const SECURITY_EMAIL = "can@withrelic.com";
export const SECURITY_POLICY_URL = `${SITE_GITHUB_URL}/security/policy`;
export const BLOG_PATH = "/blog";
export const CHANGELOG_PATH = "/changelog";
export const BLOG_TITLE = "Blog";
export const CHANGELOG_TITLE = "Changelog";
export const BLOG_FEED_PATH = "/blog/rss.xml";
export const CHANGELOG_FEED_PATH = "/changelog/rss.xml";
export const PUBLIC_SITE_ROUTES = [
  "/",
  DOWNLOAD_PATH,
  AGENTS_PATH,
  ENTERPRISE_PATH,
  CONTACT_PATH,
  BLOG_PATH,
  CHANGELOG_PATH,
  ...Object.keys(LEGAL_PAGES).map((slug) => `/${slug}`),
] as const;

export function ogImagePath(type: string, fields: Record<string, string> = {}) {
  return `/og?${new URLSearchParams({ type, v: OG_VERSION, ...fields })}`;
}

export const SITE_FAQS = [
  {
    question: "Can Relic read my secrets?",
    answer:
      "No. Relic encrypts values on your device before syncing them. The server can see key names, but it only stores encrypted values.",
  },
  {
    question: "What can my AI agent see?",
    answer:
      "In check mode, Relic reports which names are missing. In review mode, you approve each command and its keys, and the agent gets the exit status without logs. Relic does not return decrypted values to the agent. If your policy allows it, the agent also gets the last lines of a failed run, with the known values removed. Only approve code you trust.",
  },
  {
    question: "How do I install Relic?",
    answer:
      "Install the CLI with curl, Homebrew, npm, Bun, or PowerShell, then run relic login. The VS Code and Cursor extension is on the Visual Studio Marketplace and Open VSX. Docs cover the web vault, Chrome extension, and Mac app.",
  },
  {
    question: "Is Relic open source?",
    answer:
      "Yes. The CLI, cryptography, and clients are public under the MIT license. The security whitepaper describes the encryption design and its limits.",
  },
  {
    question: "Can I self-host Relic?",
    answer:
      "Yes, if you arrange it with us. The code is public under the MIT license, and we help you run Relic in your own cloud or on your own servers. We can also run a dedicated instance for you.",
  },
  {
    question: "How is this different from a .env file?",
    answer:
      "A .env file leaves plaintext values in your project. With relic run, your app reads the same environment variables, but Relic decrypts them locally and passes them to the process in memory.",
  },
  {
    question: "Can I import my existing .env files?",
    answer:
      "Yes. Paste your .env into the terminal editor or run relic import. You can also import from JSON, Doppler, Infisical, Vercel, or 1Password.",
  },
  {
    question: "How does Relic compare with Doppler, Infisical, 1Password, and dotenvx?",
    answer:
      "Relic decrypts values only on your device and does not return them to a coding agent. The comparison covers who can decrypt your values, what an agent sees, self-hosting, and price for all five, and says when Relic is the wrong choice.",
  },
  {
    question: "Can I share secrets with my team?",
    answer: `Yes. On Pro, you can share each project with ${PRO_COLLABORATORS_PER_PROJECT} people by email, with end-to-end encryption. They don't need a paid plan. Team adds projects that belong to your organization, roles, SSO, and SCIM for $${TEAM_PRICE_PER_PERSON_USD} per person per month.`,
  },
  {
    question: "What happens to my secrets if I cancel?",
    answer: `You keep them. When a paid plan ends, you have ${GRACE_PERIOD_DAYS} days to renew. A trial that ends without a payment has none. After that your secrets are read-only: you can read, export, and delete them, but not add or change them. On Pro, the people you shared a project with lose access until you subscribe again.`,
  },
  {
    question: "Does Relic work in CI/CD?",
    answer:
      "Yes. Pro includes service accounts, OIDC trust policies, and API keys for GitHub Actions, GitLab CI, and other pipelines. Service accounts also work with the Relic Kubernetes and Terraform providers.",
  },
  {
    question: "Which operating systems and languages are supported?",
    answer:
      "Relic syncs encrypted values across macOS, Linux, and Windows. Any program that reads environment variables can use relic run, regardless of language. You can also use the terminal UI, web vault, and the VS Code or Cursor extension.",
  },
] as const;

export function getAbsoluteUrl(path = "/"): string {
  return new URL(path, SITE_URL).toString();
}
