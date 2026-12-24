// Single source of truth for plan entitlements. The Autumn dashboard must mirror these
// numbers (plans `pro_plan`, `pro_12`, `pro_12_yearly` and `team`, features `projects`,
// `additional_shares` and `seats`), since Autumn only bills for the usage we report; it never decides access.

/** The $9 plan sold until the new pricing. Its subscribers keep the price and the entitlements. */
export const LEGACY_PRO_PLAN_ID = "pro_plan";
export const PRO_PLAN_ID = "pro_12";
/** The same plan as `pro_12`, paid once a year. */
export const PRO_YEARLY_PLAN_ID = "pro_12_yearly";
/** Bought by an organization: $30 with 3 people included, then $10 for each `seats` above that. */
export const TEAM_PLAN_ID = "team";

export type BillingInterval = "month" | "year";

export function isNewProPlan(planId: string | undefined): boolean {
  return planId === PRO_PLAN_ID || planId === PRO_YEARLY_PLAN_ID;
}

export const BillingFeature = {
  Projects: "projects",
  AdditionalShares: "additional_shares",
  Seats: "seats",
} as const;

export type BillingFeatureId = (typeof BillingFeature)[keyof typeof BillingFeature];

/** `none` is an account without a plan: it can read and export, but not add or change anything. */
export type PlanId = "none" | "free" | "legacyPro" | "pro";

export type PlanLimits = {
  includedProjects: number;
  includedSharesPerProject: number;
  canShare: boolean;
  /** Extra projects can be bought. */
  canPurchaseAddOns: boolean;
  /** Extra collaborators can be bought. Without it, `includedSharesPerProject` is a hard limit. */
  canPurchaseShares: boolean;
  serviceAccounts: boolean;
  apiKeys: boolean;
  protectedEnvironments: boolean;
  /** Can add an identity provider or a SCIM connection. */
  sso: boolean;
};

const NO_PAID_FEATURES = {
  includedSharesPerProject: 0,
  canShare: false,
  canPurchaseAddOns: false,
  canPurchaseShares: false,
  serviceAccounts: false,
  apiKeys: false,
  protectedEnvironments: false,
  sso: false,
};

export const PLANS: Record<PlanId, PlanLimits> = {
  none: { includedProjects: 0, ...NO_PAID_FEATURES },
  free: { includedProjects: 1, ...NO_PAID_FEATURES },
  legacyPro: {
    includedProjects: 5,
    includedSharesPerProject: 5,
    canShare: true,
    canPurchaseAddOns: true,
    canPurchaseShares: true,
    serviceAccounts: true,
    apiKeys: true,
    protectedEnvironments: true,
    sso: true,
  },
  pro: {
    includedProjects: 5,
    includedSharesPerProject: 2,
    canShare: true,
    canPurchaseAddOns: true,
    canPurchaseShares: false,
    serviceAccounts: true,
    apiKeys: true,
    protectedEnvironments: true,
    sso: false,
  },
};

export const PLAN_PRICES_USD = { legacyPro: 9, pro: 12 } as const;
export const PRO_YEARLY_PRICE_USD = 120;

export const TEAM_PRICE_PER_PERSON_USD = 10;
export const TEAM_MIN_PEOPLE = 3;

export function getTeamSeats(people: number): number {
  return Math.max(people, TEAM_MIN_PEOPLE);
}

export function getTeamMonthlyPrice(people: number): number {
  return getTeamSeats(people) * TEAM_PRICE_PER_PERSON_USD;
}

export const ADD_ON_PRICES_USD = {
  project: 2,
  share: 1,
} as const;

/** The trial of both Pro and Team. */
export const PRO_TRIAL_DAYS = 7;

export const MAX_SERVICE_ACCOUNTS_PER_PROJECT = 5;
export const MAX_API_KEYS_PER_USER = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
export const GRACE_PERIOD_DAYS = 7;
export const GRACE_PERIOD_MS = GRACE_PERIOD_DAYS * DAY_MS;
export const FREE_END_NOTICE_DAYS = 30;
export const FREE_END_NOTICE_MS = FREE_END_NOTICE_DAYS * DAY_MS;

export type PricingSchedule = {
  /** When the $12 Pro replaced the $9 one. Accounts created from then on have no Free plan. */
  launchedAt: number | null;
  /** When Free ends for the accounts that had it before the launch. */
  freeEndsAt: number | null;
};

function readTime(value: string | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

const NEW_PRICING_LAUNCH = "2026-12-24T13:00:00Z";

/**
 * NEW_PRICING_LAUNCHED_AT, an ISO 8601 environment variable of the deployment, replaces the launch
 * date. Any other text, such as "off", brings the old Free and $9 Pro plans back. FREE_PLAN_ENDS_AT
 * has no effect before the launch.
 */
export function getPricingSchedule(): PricingSchedule {
  const launchedAt = readTime(process.env.NEW_PRICING_LAUNCHED_AT ?? NEW_PRICING_LAUNCH);
  return {
    launchedAt,
    freeEndsAt: launchedAt === null ? null : readTime(process.env.FREE_PLAN_ENDS_AT),
  };
}

export function isNewPricingLive(now = Date.now(), schedule = getPricingSchedule()): boolean {
  return schedule.launchedAt !== null && now >= schedule.launchedAt;
}

export type PlanFields = {
  hasPro: boolean;
  planDowngradedAt?: number | null;
  createdAt?: number;
  /** The Autumn plan. Subscribers from before the new pricing have none recorded. */
  subscriptionPlanId?: string;
  trialEndsAt?: number;
};

export type PlanState = {
  plan: PlanId;
  limits: PlanLimits;
  isPro: boolean;
  isTrial: boolean;
  /** Can add and change projects, secrets and vault items. */
  canWrite: boolean;
  inGracePeriod: boolean;
  gracePeriodDaysRemaining: number;
  /** Projects beyond the free allowance are locked once the grace period ends. */
  isRestricted: boolean;
};

function hasFreePlan(user: PlanFields, now: number, schedule: PricingSchedule): boolean {
  const { launchedAt, freeEndsAt } = schedule;
  if (launchedAt === null || now < launchedAt) return true;
  if (freeEndsAt !== null && now >= freeEndsAt) return false;
  if (user.createdAt !== undefined && user.createdAt >= launchedAt) return false;
  return !user.planDowngradedAt || user.planDowngradedAt < launchedAt;
}

/** A trial that ended without a payment gets no grace period on top. */
function endedInTrial(user: PlanFields): boolean {
  return (
    !!user.planDowngradedAt &&
    user.trialEndsAt !== undefined &&
    user.planDowngradedAt <= user.trialEndsAt + DAY_MS
  );
}

export function getPlanState(
  user: PlanFields,
  now = Date.now(),
  schedule = getPricingSchedule(),
): PlanState {
  const plan: PlanId = user.hasPro
    ? isNewProPlan(user.subscriptionPlanId)
      ? "pro"
      : "legacyPro"
    : hasFreePlan(user, now, schedule)
      ? "free"
      : "none";
  const remainingMs =
    !user.hasPro && user.planDowngradedAt && !endedInTrial(user)
      ? user.planDowngradedAt + GRACE_PERIOD_MS - now
      : 0;
  const inGracePeriod = remainingMs > 0;

  return {
    plan,
    limits: PLANS[plan],
    isPro: user.hasPro,
    isTrial: user.hasPro && (user.trialEndsAt ?? 0) > now,
    canWrite: plan !== "none" || inGracePeriod,
    inGracePeriod,
    gracePeriodDaysRemaining: inGracePeriod ? Math.ceil(remainingMs / DAY_MS) : 0,
    isRestricted: !user.hasPro && !inGracePeriod,
  };
}

const PLAN_NAMES: Record<PlanId, string> = {
  none: "No plan",
  free: "Free",
  legacyPro: "Pro",
  pro: "Pro",
};

/** The plan as people see it, for clients that only print it. */
export function getPlanName(state: PlanState): string {
  return state.isTrial ? "Pro trial" : PLAN_NAMES[state.plan];
}

/** Paid integrations (API keys, service accounts) keep working through the downgrade grace period. */
export function hasPaidAccess(user: PlanFields, now = Date.now()): boolean {
  const state = getPlanState(user, now);
  return state.isPro || state.inGracePeriod;
}

type ProjectLike<Id extends string> = { _id: Id; createdAt: number };

/** When restricted, only the newest projects within the free allowance stay accessible. */
export function getAccessibleProjectIds<Id extends string>(
  activeProjects: ProjectLike<Id>[],
  state: PlanState,
): Set<Id> {
  if (!state.isRestricted) {
    return new Set(activeProjects.map((p) => p._id));
  }

  const newestFirst = [...activeProjects].sort(
    (a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id),
  );

  return new Set(newestFirst.slice(0, state.limits.includedProjects).map((p) => p._id));
}

/** Collaborators billed on top of the plan, for one project. */
export function paidSharesFor(activeShareCount: number, limits: PlanLimits): number {
  return limits.canPurchaseShares
    ? Math.max(0, activeShareCount - limits.includedSharesPerProject)
    : 0;
}
