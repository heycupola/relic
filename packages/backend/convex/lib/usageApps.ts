import type { ConsumerKind, ConsumerState } from "./usageSchema";

/** What the clients need of a consumer. `getProjectUsage` returns more. */
export interface UsagePlace {
  id: string;
  kind: ConsumerKind;
  name: string | null;
  device: string | null;
  userEmail: string | null;
  state: ConsumerState;
  confirmed: boolean;
  usedAfterRetirement: boolean;
  lastSeenAt: number;
}

/** One app in every place it runs: a repository on two devices, in CI and with an agent. */
export interface UsageApp<T extends UsagePlace = UsagePlace> {
  id: string;
  name: string | null;
  places: T[];
  state: ConsumerState;
  /** A person confirmed this state for every place. */
  confirmed: boolean;
  usedAfterRetirement: boolean;
  lastSeenAt: number;
}

const REPOSITORY_KINDS: ReadonlySet<ConsumerKind> = new Set(["repository", "agent", "ci"]);

/** Groups consumers by the repository they name. Anything else is an app of its own. */
export function groupUsageApps<T extends UsagePlace>(consumers: readonly T[]): UsageApp<T>[] {
  const groups = new Map<string, T[]>();
  for (const consumer of consumers) {
    const isRepository = REPOSITORY_KINDS.has(consumer.kind) && consumer.name !== null;
    const key = isRepository ? `repository:${consumer.name!.toLowerCase()}` : consumer.id;
    const group = groups.get(key);
    if (group) group.push(consumer);
    else groups.set(key, [consumer]);
  }
  return [...groups.values()].map(toUsageApp).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function toUsageApp<T extends UsagePlace>(consumers: readonly T[]): UsageApp<T> {
  const places = [...consumers].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  const states = new Set(places.map((place) => place.state));
  const state = states.has("active") ? "active" : states.has("quiet") ? "quiet" : "retired";
  return {
    id: places[0]!.id,
    name: places[0]!.name,
    places,
    state,
    confirmed: places.every((place) => place.confirmed && place.state === state),
    usedAfterRetirement: places.some((place) => place.usedAfterRetirement),
    lastSeenAt: places[0]!.lastSeenAt,
  };
}

interface UsedKey {
  uses: readonly { consumerId: string; lastReadAt: number }[];
}

/** The keys that any place of an app was given, each with the day of the latest read. */
export function keysOfUsageApp<K extends UsedKey>(
  app: Pick<UsageApp, "places">,
  keys: readonly K[],
): (K & { lastReadAt: number })[] {
  const ids = new Set(app.places.map((place) => place.id));
  return keys.flatMap((key) => {
    const own = key.uses.filter((use) => ids.has(use.consumerId)).map((use) => use.lastReadAt);
    return own.length > 0 ? [{ ...key, lastReadAt: Math.max(...own) }] : [];
  });
}

export interface KeyProvider {
  name: string;
  /** Where a person replaces the key. Missing where it depends on their own server. */
  url?: string;
  /** What `relic rotate` calls it, for the providers it can rotate by itself. */
  rotates?: "stripe" | "aws" | "postgres";
}

/** Providers by the names their keys usually have. The first match counts. */
const KEY_PROVIDERS: readonly (readonly [RegExp, KeyProvider])[] = [
  [/STRIPE/, { name: "Stripe", url: "https://dashboard.stripe.com/apikeys", rotates: "stripe" }],
  [
    /^(?:AWS|S3)_|_AWS_/,
    {
      name: "AWS",
      url: "https://console.aws.amazon.com/iam/home#/security_credentials",
      rotates: "aws",
    },
  ],
  [/SUPABASE/, { name: "Supabase", url: "https://supabase.com/dashboard" }],
  [/POSTGRES|^PG|DATABASE_URL|^DB_(?:URL|PASS)/, { name: "PostgreSQL", rotates: "postgres" }],
  [/OPENAI/, { name: "OpenAI", url: "https://platform.openai.com/api-keys" }],
  [/ANTHROPIC|CLAUDE/, { name: "Anthropic", url: "https://platform.claude.com/settings/keys" }],
  [/GEMINI/, { name: "Google AI Studio", url: "https://aistudio.google.com/apikey" }],
  [
    /^(?:GOOGLE|GCP|FIREBASE)_/,
    { name: "Google Cloud", url: "https://console.cloud.google.com/apis/credentials" },
  ],
  [/^(?:GITHUB|GH)_/, { name: "GitHub", url: "https://github.com/settings/tokens" }],
  [
    /^GITLAB_/,
    { name: "GitLab", url: "https://gitlab.com/-/user_settings/personal_access_tokens" },
  ],
  [/^NPM_/, { name: "npm", url: "https://www.npmjs.com/settings/~/tokens" }],
  [/SENTRY/, { name: "Sentry", url: "https://sentry.io/settings/" }],
  [/RESEND/, { name: "Resend", url: "https://resend.com/api-keys" }],
  [/SENDGRID/, { name: "SendGrid", url: "https://app.sendgrid.com/settings/api_keys" }],
  [/TWILIO/, { name: "Twilio", url: "https://console.twilio.com/" }],
  [/^SLACK_/, { name: "Slack", url: "https://api.slack.com/apps" }],
  [/^DISCORD_/, { name: "Discord", url: "https://discord.com/developers/applications" }],
  [/^VERCEL_/, { name: "Vercel", url: "https://vercel.com/account/tokens" }],
  [
    /^(?:CLOUDFLARE|CF)_/,
    { name: "Cloudflare", url: "https://dash.cloudflare.com/profile/api-tokens" },
  ],
  [/CLERK/, { name: "Clerk", url: "https://dashboard.clerk.com/" }],
  [/CONVEX/, { name: "Convex", url: "https://dashboard.convex.dev/" }],
  [/POSTHOG/, { name: "PostHog", url: "https://app.posthog.com/" }],
  [/UPSTASH/, { name: "Upstash", url: "https://console.upstash.com/" }],
  [/LINEAR/, { name: "Linear", url: "https://linear.app/settings" }],
];

/** Who most likely issued a key, going by its name alone. */
export function keyProviderOf(key: string): KeyProvider | null {
  const name = key.toUpperCase();
  return KEY_PROVIDERS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}
