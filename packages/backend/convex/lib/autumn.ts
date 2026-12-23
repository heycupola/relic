import { Autumn } from "autumn-js";
import { type BillingFeatureId, LEGACY_PRO_PLAN_ID, PRO_PLAN_ID, PRO_TRIAL_DAYS } from "./plans";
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
  /** The active Pro plan, when there is one. */
  planId?: string;
  trialEndsAt?: number;
  usage: Partial<Record<BillingFeatureId, number>>;
};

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
      active.find((s) => s.planId === PRO_PLAN_ID);

    const usage: AutumnSnapshot["usage"] = {};
    for (const [featureId, balance] of Object.entries(result.balances)) {
      usage[featureId as BillingFeatureId] = balance.usage;
    }

    return {
      hasActivePro: pro !== undefined,
      planId: pro?.planId,
      trialEndsAt: pro?.trialEndsAt ?? undefined,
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
      ...(planId === PRO_PLAN_ID && {
        freeTrial: trial
          ? { durationLength: PRO_TRIAL_DAYS, durationType: "day" as const, cardRequired: true }
          : null,
      }),
      successUrl: `${getSiteUrl()}/subscription/success`,
      redirectMode: "if_required",
    });

    return result.paymentUrl;
  },

  async createPortalUrl(customerId: string, returnPath = "/dashboard"): Promise<string> {
    const result = await getClient().billing.openCustomerPortal({
      customerId,
      returnUrl: `${getSiteUrl()}${returnPath}`,
    });
    return result.url;
  },

  async cancelProImmediately(customerId: string, planId: string): Promise<void> {
    await getClient().billing.update({
      customerId,
      planId,
      cancelAction: "cancel_immediately",
    });
  },
};
