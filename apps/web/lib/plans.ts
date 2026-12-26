import {
  ADD_ON_PRICES_USD,
  type BillingInterval,
  GRACE_PERIOD_DAYS,
  getTeamMonthlyPrice,
  getTeamSeats,
  MAX_API_KEYS_PER_USER,
  MAX_SERVICE_ACCOUNTS_PER_PROJECT,
  PLAN_PRICES_USD,
  type PlanLimits,
  PLANS,
  PRO_TRIAL_DAYS,
  PRO_YEARLY_PRICE_USD,
  TEAM_MIN_PEOPLE,
  TEAM_PRICE_PER_PERSON_USD,
} from "@repo/backend/convex/lib/plans";

/** The terms of Pro that a page describes. The dashboard gets them from the account's billing. */
export type ProTerms = { priceUsd: number; limits: PlanLimits; interval?: BillingInterval };

// The public pages describe the plan on sale. Limits and prices come from the backend.
export const PRO_ON_SALE: ProTerms = {
  priceUsd: PLAN_PRICES_USD.pro,
  limits: PLANS.pro,
};

export const PRO_PRICE_USD = PRO_ON_SALE.priceUsd;

export const PRO_PROJECTS = PRO_ON_SALE.limits.includedProjects;
export const PRO_COLLABORATORS_PER_PROJECT = PRO_ON_SALE.limits.includedSharesPerProject;
export const EXTRA_PROJECT_PRICE_USD = ADD_ON_PRICES_USD.project;
export const EXTRA_COLLABORATOR_PRICE_USD = ADD_ON_PRICES_USD.share;
export const MAX_API_KEYS = MAX_API_KEYS_PER_USER;
export {
  GRACE_PERIOD_DAYS,
  getTeamMonthlyPrice,
  getTeamSeats,
  MAX_SERVICE_ACCOUNTS_PER_PROJECT,
  PRO_TRIAL_DAYS,
  PRO_YEARLY_PRICE_USD,
  TEAM_MIN_PEOPLE,
  TEAM_PRICE_PER_PERSON_USD,
};
export type { BillingInterval };

export const PRO_PRICE_LABEL = `$${PRO_PRICE_USD}/month`;

export interface PlanFeature {
  id: string;
  /** Emphasized lead-in; `rest` continues the sentence. */
  highlight: string;
  rest: string;
}

export function planFeatureText(feature: PlanFeature): string {
  return `${feature.highlight}${feature.rest}`;
}
