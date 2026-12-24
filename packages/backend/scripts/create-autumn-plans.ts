/**
 * Creates the plans of the new pricing in Autumn, with the ids and prices the code expects. It
 * only adds what is missing and never changes a plan that exists.
 *
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts            # shows what it would do
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts --apply    # sandbox
 *     AUTUMN_SECRET_KEY=... bun scripts/create-autumn-plans.ts --apply --live
 */
import { Autumn } from "autumn-js";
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
} from "../convex/lib/plans";

type NewPlan = Parameters<Autumn["plans"]["create"]>[0];

const apply = process.argv.includes("--apply");
const allowLive = process.argv.includes("--live");

const secretKey = process.env.AUTUMN_SECRET_KEY;
if (!secretKey) throw new Error("Set AUTUMN_SECRET_KEY");
const autumn = new Autumn({ secretKey });

const { list: plans } = await autumn.plans.list({});
const { list: features } = await autumn.features.list();

const legacy = plans.find((plan) => plan.id === LEGACY_PRO_PLAN_ID);
if (!legacy) throw new Error(`${LEGACY_PRO_PLAN_ID} not found: is this the right Autumn account?`);
if (!features.some((feature) => feature.id === BillingFeature.Projects)) {
  throw new Error(`The ${BillingFeature.Projects} feature not found`);
}
console.log(`Autumn environment: ${legacy.env}`);
if (apply && legacy.env !== "sandbox" && !allowLive) {
  throw new Error("This is not the sandbox. Add --live to create the plans here.");
}

type PlanItem = NonNullable<NewPlan["items"]>[number];

/** Extra projects are counted at the end of each month, like on the $9 plan. */
const projects: PlanItem = {
  featureId: BillingFeature.Projects,
  included: PLANS.pro.includedProjects,
  price: {
    amount: ADD_ON_PRICES_USD.project,
    interval: "month",
    billingUnits: 1,
    billingMethod: "usage_based",
  },
};
/**
 * Seats are paid up front, and a change is charged or credited right away. Usage-based seats cost
 * nothing until the period ends, so a team could add people, cancel and never pay for them.
 */
const seats: PlanItem = {
  featureId: BillingFeature.Seats,
  included: TEAM_MIN_PEOPLE,
  price: {
    amount: TEAM_PRICE_PER_PERSON_USD,
    interval: "month",
    billingUnits: 1,
    billingMethod: "prepaid",
  },
  proration: { onIncrease: "prorate_immediately", onDecrease: "prorate_immediately" },
};
// The same group as the $9 plan, so an account has only one of them.
const group = legacy.group ?? undefined;

const wanted: NewPlan[] = [
  {
    planId: PRO_PLAN_ID,
    name: "Pro",
    group,
    price: { amount: PLAN_PRICES_USD.pro, interval: "month" },
    items: [projects],
  },
  {
    planId: PRO_YEARLY_PLAN_ID,
    name: "Pro (yearly)",
    group,
    price: { amount: PRO_YEARLY_PRICE_USD, interval: "year" },
    items: [projects],
  },
  {
    planId: TEAM_PLAN_ID,
    name: "Team",
    group: "team",
    price: { amount: TEAM_MIN_PEOPLE * TEAM_PRICE_PER_PERSON_USD, interval: "month" },
    items: [seats],
  },
];

if (features.some((feature) => feature.id === BillingFeature.Seats)) {
  console.log(`${BillingFeature.Seats}: exists`);
} else {
  console.log(`${BillingFeature.Seats}: ${apply ? "creating" : "missing"}`);
  if (apply) {
    await autumn.features.create({
      featureId: BillingFeature.Seats,
      name: "Seats",
      type: "metered",
      consumable: false,
    });
  }
}

for (const plan of wanted) {
  if (plans.some((existing) => existing.id === plan.planId)) {
    console.log(`${plan.planId}: exists, left as it is`);
    continue;
  }
  console.log(`${plan.planId}: ${apply ? "creating" : "missing"}`, JSON.stringify(plan));
  if (apply) await autumn.plans.create(plan);
}
if (!apply) console.log("Nothing was changed. Add --apply to create what is missing.");
