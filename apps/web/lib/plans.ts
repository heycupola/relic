import {
  ADD_ON_PRICES_USD,
  GRACE_PERIOD_DAYS,
  MAX_API_KEYS_PER_USER,
  MAX_SERVICE_ACCOUNTS_PER_PROJECT,
  PLAN_PRICES_USD,
  type PlanLimits,
  PLANS,
} from "@repo/backend/convex/lib/plans";

/** The terms of Pro that a page describes. The dashboard gets them from the account's billing. */
export type ProTerms = { priceUsd: number; limits: PlanLimits };

// The public pages describe the plan on sale. Limits and prices come from the backend.
export const PRO_ON_SALE: ProTerms = {
  priceUsd: PLAN_PRICES_USD.legacyPro,
  limits: PLANS.legacyPro,
};

export const FREE_PRICE_USD = 0;
export const PRO_PRICE_USD = PRO_ON_SALE.priceUsd;

export const FREE_PROJECTS = PLANS.free.includedProjects;
export const PRO_PROJECTS = PRO_ON_SALE.limits.includedProjects;
export const PRO_COLLABORATORS_PER_PROJECT = PRO_ON_SALE.limits.includedSharesPerProject;
export const EXTRA_PROJECT_PRICE_USD = ADD_ON_PRICES_USD.project;
export const EXTRA_COLLABORATOR_PRICE_USD = ADD_ON_PRICES_USD.share;
export const MAX_API_KEYS = MAX_API_KEYS_PER_USER;
export { GRACE_PERIOD_DAYS, MAX_SERVICE_ACCOUNTS_PER_PROJECT };

export const PRO_PRICE_LABEL = `$${PRO_PRICE_USD}/month`;

export const ADD_ONS = [
  `$${EXTRA_PROJECT_PRICE_USD}/month per extra project`,
  `$${EXTRA_COLLABORATOR_PRICE_USD}/month per extra collaborator`,
] as const;

export interface PlanFeature {
  id: string;
  /** Emphasized lead-in; `rest` continues the sentence. */
  highlight: string;
  rest: string;
}

export const PRO_FEATURES: readonly PlanFeature[] = [
  {
    id: "sharing",
    highlight: "Encrypted team sharing",
    rest: `, ${PRO_COLLABORATORS_PER_PROJECT} collaborators per project included`,
  },
  {
    id: "projects",
    highlight: `${PRO_PROJECTS} projects`,
    rest: " included (up to 50 history versions/secret)",
  },
  { id: "service-accounts", highlight: "Service accounts & OIDC", rest: " for passwordless CI/CD" },
  { id: "api-keys", highlight: "API keys", rest: " for programmatic & pipeline access" },
  {
    id: "protected-environments",
    highlight: "Protected environments",
    rest: " with second-member approval & break-glass audit logs",
  },
  {
    id: "sso-scim",
    highlight: "SSO & SCIM provisioning",
    rest: " (SAML 2.0, OIDC, Okta, Entra ID) with no SSO tax",
  },
  { id: "early-access", highlight: "Key rotation & revocation", rest: " with full audit logs" },
];

export const FREE_FEATURES = [
  `${FREE_PROJECTS} project with environments & folders`,
  "End-to-end encrypted on your device",
  "CLI, TUI & VS Code / Cursor extension",
  "MCP server for Cursor, Claude Code & Codex",
  "Platform sync (Vercel, Cloudflare, GitHub, Fly & more)",
  "Leak guard pre-commit hooks & secret checks",
] as const;

export const FREE_EXCLUSIONS = [
  "No project sharing",
  "No CI/CD integration",
  "No protected environments or SSO/SCIM",
] as const;

export function planFeatureText(feature: PlanFeature): string {
  return `${feature.highlight}${feature.rest}`;
}
