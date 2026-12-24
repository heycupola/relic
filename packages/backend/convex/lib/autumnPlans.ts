import type { Autumn } from "autumn-js";
import {
  ADD_ON_PRICES_USD,
  BillingFeature,
  LEGACY_PRO_PLAN_ID,
  PLAN_PRICES_USD,
  PLANS,
  PRO_PLAN_ID,
  PRO_YEARLY_PLAN_ID,
  PRO_YEARLY_PRICE_USD,
  TEAM_MIN_PEOPLE,
  TEAM_PLAN_ID,
  TEAM_PRICE_PER_PERSON_USD,
} from "./plans";

type NewPlan = Parameters<Autumn["plans"]["create"]>[0];
type PlanItem = NonNullable<NewPlan["items"]>[number];
type StoredPlan = Awaited<ReturnType<Autumn["plans"]["list"]>>["list"][number];

/** Extra projects are counted at the end of each month, like on the $9 plan. */
const projects = {
  featureId: BillingFeature.Projects,
  included: PLANS.pro.includedProjects,
  price: {
    amount: ADD_ON_PRICES_USD.project,
    interval: "month",
    billingUnits: 1,
    billingMethod: "usage_based",
  },
} satisfies PlanItem;

/**
 * Seats are paid up front, and a change is charged or credited right away. Usage-based seats cost
 * nothing until the period ends, so a team could add people, cancel and never pay for them.
 */
const seats = {
  featureId: BillingFeature.Seats,
  included: TEAM_MIN_PEOPLE,
  price: {
    amount: TEAM_PRICE_PER_PERSON_USD,
    interval: "month",
    billingUnits: 1,
    billingMethod: "prepaid",
  },
  proration: { onIncrease: "prorate_immediately", onDecrease: "prorate_immediately" },
} satisfies PlanItem;

function newPricingPlans(proGroup: string | undefined) {
  return [
    {
      planId: PRO_PLAN_ID,
      name: "Pro",
      group: proGroup,
      price: { amount: PLAN_PRICES_USD.pro, interval: "month" },
      item: projects,
    },
    {
      planId: PRO_YEARLY_PLAN_ID,
      name: "Pro (yearly)",
      group: proGroup,
      price: { amount: PRO_YEARLY_PRICE_USD, interval: "year" },
      item: projects,
    },
    {
      planId: TEAM_PLAN_ID,
      name: "Team",
      group: "team",
      price: { amount: TEAM_MIN_PEOPLE * TEAM_PRICE_PER_PERSON_USD, interval: "month" },
      item: seats,
    },
  ] satisfies (Omit<NewPlan, "items"> & { item: PlanItem })[];
}

/** What about a stored plan differs from the one the code sells. */
export function findPlanMismatches(
  wanted: ReturnType<typeof newPricingPlans>[number],
  stored: Pick<StoredPlan, "price" | "items">,
): string[] {
  const { item } = wanted;
  const found = stored.items.find(({ featureId }) => featureId === item.featureId);
  const checks: [string, unknown, unknown][] = [
    ["price", wanted.price.amount, stored.price?.amount],
    ["interval", wanted.price.interval, stored.price?.interval],
    [`included ${item.featureId}`, item.included, found?.included],
    [`${item.featureId} price`, item.price.amount, found?.price?.amount],
    [`${item.featureId} interval`, item.price.interval, found?.price?.interval],
    [`${item.featureId} billing`, item.price.billingMethod, found?.price?.billingMethod],
  ];
  return checks
    .filter(([, expected, actual]) => expected !== actual)
    .map(([name, expected, actual]) => `${name} is ${actual}, expected ${expected}`);
}

export type PlanSetup = {
  environment: string;
  plans: { id: string; state: "exists" | "created" | "missing"; mismatches: string[] }[];
};

/**
 * Brings the plans of the new pricing into Autumn. It only adds what is missing and never changes
 * a plan that exists: one that differs is reported instead.
 */
export async function setUpPlans(
  autumn: Autumn,
  options: { apply: boolean; allowLive: boolean },
): Promise<PlanSetup> {
  const { list: plans } = await autumn.plans.list({});
  const { list: features } = await autumn.features.list();

  const legacy = plans.find((plan) => plan.id === LEGACY_PRO_PLAN_ID);
  if (!legacy) throw new Error(`${LEGACY_PRO_PLAN_ID} not found: is this the right account?`);
  if (!features.some((feature) => feature.id === BillingFeature.Projects)) {
    throw new Error(`The ${BillingFeature.Projects} feature was not found`);
  }
  if (options.apply && legacy.env !== "sandbox" && !options.allowLive) {
    throw new Error("This is not the sandbox. Allow live to create the plans here.");
  }

  if (options.apply && !features.some((feature) => feature.id === BillingFeature.Seats)) {
    await autumn.features.create({
      featureId: BillingFeature.Seats,
      name: "Seats",
      type: "metered",
      consumable: false,
    });
  }

  const result: PlanSetup = { environment: legacy.env, plans: [] };
  // The same group as the $9 plan, so an account has only one of them.
  for (const wanted of newPricingPlans(legacy.group ?? undefined)) {
    const { item, ...plan } = wanted;
    const existing = plans.find(({ id }) => id === wanted.planId);
    if (!existing && !options.apply) {
      result.plans.push({ id: wanted.planId, state: "missing", mismatches: [] });
      continue;
    }
    const stored = existing ?? (await autumn.plans.create({ ...plan, items: [item] }));
    result.plans.push({
      id: wanted.planId,
      state: existing ? "exists" : "created",
      mismatches: findPlanMismatches(wanted, stored),
    });
  }
  return result;
}
