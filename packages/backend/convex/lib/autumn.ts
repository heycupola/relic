import { Autumn } from "autumn-js";
import {
  BillingFeature,
  type BillingFeatureId,
  isNewProPlan,
  LEGACY_PRO_PLAN_ID,
  PRO_TRIAL_DAYS,
  TEAM_PLAN_ID,
} from "./plans";
import { type PlanSetup, setUpPlans } from "./autumnPlans";
import { getSiteUrl } from "./site";

let client: Autumn | null = null;

function getClient(): Autumn {
  if (!client) {
    const secretKey = process.env.AUTUMN_SECRET_KEY;
    if (!secretKey) {
      throw new Error("AUTUMN_SECRET_KEY is not configured");
    }
    client = new Autumn({ secretKey, timeoutMs: 10_000 });
  }
  return client;
}

export type BillingCustomer = {
  id: string;
  name?: string | null;
  email?: string | null;
};

export type AutumnSnapshot = {
  hasActivePro: boolean;
  /** Only an organization's customer can have it. */
  hasActiveTeam: boolean;
  teamTrialEndsAt?: number;
  /** The seats the organization pays for, the included ones among them. */
  teamSeats?: number;
  /** The active Pro plan, when there is one. */
  planId?: string;
  trialEndsAt?: number;
  /** The plan stops at the end of the period or trial, so nothing is charged then. */
  isProCancelled?: boolean;
  isTeamCancelled?: boolean;
  /** The plan is off because a payment failed, not because someone cancelled it. */
  isProPastDue?: boolean;
  isTeamPastDue?: boolean;
  usage: Partial<Record<BillingFeatureId, number>>;
};

function getFreeTrial(trial: boolean) {
  return trial
    ? { durationLength: PRO_TRIAL_DAYS, durationType: "day" as const, cardRequired: true }
    : null;
}

export const autumnApi = {
  async getSnapshot(customer: BillingCustomer): Promise<AutumnSnapshot> {
    const result = await getClient().customers.getOrCreate({
      customerId: customer.id,
      name: customer.name ?? undefined,
      email: customer.email ?? undefined,
    });

    const active = result.subscriptions.filter((s) => s.status === "active" && !s.pastDue);
    // The old plan wins, so nobody loses its entitlements while both are attached.
    const pro =
      active.find((s) => s.planId === LEGACY_PRO_PLAN_ID) ??
      active.find((s) => isNewProPlan(s.planId));

    const team = active.find((s) => s.planId === TEAM_PLAN_ID);

    const pastDue = result.subscriptions.filter((s) => s.status === "active" && s.pastDue);

    const usage: AutumnSnapshot["usage"] = {};
    for (const [featureId, balance] of Object.entries(result.balances)) {
      usage[featureId as BillingFeatureId] = balance.usage;
    }

    return {
      hasActivePro: pro !== undefined,
      hasActiveTeam: team !== undefined,
      teamTrialEndsAt: team?.trialEndsAt ?? undefined,
      teamSeats: team && result.balances[BillingFeature.Seats]?.granted,
      planId: pro?.planId,
      trialEndsAt: pro?.trialEndsAt ?? undefined,
      isProCancelled: typeof pro?.canceledAt === "number",
      isTeamCancelled: typeof team?.canceledAt === "number",
      isProPastDue: pastDue.some((s) => s.planId === LEGACY_PRO_PLAN_ID || isNewProPlan(s.planId)),
      isTeamPastDue: pastDue.some((s) => s.planId === TEAM_PLAN_ID),
      usage,
    };
  },

  async track(customerId: string, featureId: BillingFeatureId, value: number): Promise<void> {
    await getClient().track({ customerId, featureId, value, async: false });
  },

  /** Returns a hosted checkout URL, or null when Autumn upgraded the customer without one. */
  async createProCheckoutUrl(
    customer: BillingCustomer,
    { planId, trial }: { planId: string; trial: boolean },
  ): Promise<string | null> {
    await getClient().customers.getOrCreate({
      customerId: customer.id,
      name: customer.name ?? undefined,
      email: customer.email ?? undefined,
    });

    const result = await getClient().billing.attach({
      customerId: customer.id,
      planId,
      // The $9 plan never had a trial, so leave its settings alone.
      ...(isNewProPlan(planId) && {
        freeTrial: getFreeTrial(trial),
      }),
      successUrl: `${getSiteUrl()}/subscription/success`,
      redirectMode: "if_required",
    });

    return result.paymentUrl;
  },

  /** Same as for Pro, with every seat the organization needs in the first payment. */
  async createTeamCheckoutUrl(
    customer: BillingCustomer,
    { trial, seats, returnPath }: { trial: boolean; seats: number; returnPath: string },
  ): Promise<string | null> {
    await getClient().customers.getOrCreate({
      customerId: customer.id,
      name: customer.name ?? undefined,
      email: customer.email ?? undefined,
    });
    const result = await getClient().billing.attach({
      customerId: customer.id,
      planId: TEAM_PLAN_ID,
      featureQuantities: [{ featureId: BillingFeature.Seats, quantity: seats }],
      freeTrial: getFreeTrial(trial),
      successUrl: `${getSiteUrl()}${returnPath}`,
      redirectMode: "if_required",
    });
    return result.paymentUrl;
  },

  /** Charges or credits the difference for the rest of the period right away, except in the trial. */
  async setTeamSeats(customerId: string, seats: number): Promise<void> {
    await getClient().billing.update({
      customerId,
      planId: TEAM_PLAN_ID,
      featureQuantities: [{ featureId: BillingFeature.Seats, quantity: seats }],
    });
  },

  async createPortalUrl(customerId: string, returnPath = "/dashboard"): Promise<string> {
    const result = await getClient().billing.openCustomerPortal({
      customerId,
      returnUrl: `${getSiteUrl()}${returnPath}`,
    });
    return result.url;
  },

  async setUpPlans(): Promise<PlanSetup> {
    return await setUpPlans(getClient(), { apply: true, allowLive: true });
  },

  async cancelImmediately(customerId: string, planId: string): Promise<void> {
    await getClient().billing.update({
      customerId,
      planId,
      cancelAction: "cancel_immediately",
    });
  },
};
