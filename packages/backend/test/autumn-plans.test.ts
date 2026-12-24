import type { Autumn } from "autumn-js";
import { afterEach, describe, expect, test, vi } from "vitest";
import { setUpPlans } from "../convex/lib/autumnPlans";

// biome-ignore lint/suspicious/noExplicitAny: Only the fields the setup reads are filled in
type Row = any;

function fakeAutumn(env: string, plans: Row[] = [], features = ["projects"]) {
  const created: Row[] = [];
  const createdFeatures: Row[] = [];
  const autumn = {
    plans: {
      list: async () => ({ list: [{ id: "pro_plan", env, group: null, items: [] }, ...plans] }),
      create: async (plan: Row) => {
        created.push(plan);
        return { id: plan.planId, price: plan.price, items: plan.items };
      },
    },
    features: {
      list: async () => ({ list: features.map((id) => ({ id })) }),
      create: async (feature: Row) => createdFeatures.push(feature),
    },
  } as unknown as Autumn;
  return { autumn, created, createdFeatures };
}

describe("setting up the Autumn plans", () => {
  test("creates the missing plans with the prices the app shows", async () => {
    const { autumn, created, createdFeatures } = fakeAutumn("live");
    const result = await setUpPlans(autumn, { apply: true, allowLive: true });
    expect(result.plans).toEqual(
      ["pro_12", "pro_12_yearly", "team"].map((id) => ({ id, state: "created", mismatches: [] })),
    );
    expect(created.map(({ planId, price }) => [planId, price.amount, price.interval])).toEqual([
      ["pro_12", 12, "month"],
      ["pro_12_yearly", 120, "year"],
      ["team", 30, "month"],
    ]);
    expect(created[2].items[0]).toMatchObject({
      featureId: "seats",
      included: 3,
      price: { amount: 10, billingMethod: "prepaid" },
    });
    expect(createdFeatures).toHaveLength(1);
  });

  test("leaves an existing plan alone and reports another price", async () => {
    const { autumn, created } = fakeAutumn("live", [
      { id: "team", price: { amount: 25, interval: "month" }, items: [] },
    ]);
    const result = await setUpPlans(autumn, { apply: true, allowLive: true });
    expect(created.map(({ planId }) => planId)).toEqual(["pro_12", "pro_12_yearly"]);
    expect(result.plans[2]).toMatchObject({ id: "team", state: "exists" });
    expect(result.plans[2]?.mismatches).toContain("price is 25, expected 30");
  });

  test("changes nothing without apply, and refuses live unless allowed", async () => {
    const { autumn, created, createdFeatures } = fakeAutumn("live");
    const result = await setUpPlans(autumn, { apply: false, allowLive: false });
    expect(result.plans.every((plan) => plan.state === "missing")).toBe(true);
    await expect(setUpPlans(autumn, { apply: true, allowLive: false })).rejects.toThrow("sandbox");
    expect([created, createdFeatures]).toEqual([[], []]);
  });
});

describe("a deployment's own setup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("autumn-js");
    vi.resetModules();
  });

  test("refuses a live Autumn account on staging and allows it on production", async () => {
    vi.stubEnv("AUTUMN_SECRET_KEY", "test");
    const { autumn, created } = fakeAutumn("live");
    vi.doMock("autumn-js", () => ({
      Autumn: class {
        plans = autumn.plans;
        features = autumn.features;
      },
    }));
    vi.resetModules();
    const { autumnApi } =
      await vi.importActual<typeof import("../convex/lib/autumn")>("../convex/lib/autumn");

    vi.stubEnv("ENVIRONMENT", "staging");
    await expect(autumnApi.setUpPlans()).rejects.toThrow("sandbox");
    expect(created).toEqual([]);

    vi.stubEnv("ENVIRONMENT", "production");
    await autumnApi.setUpPlans();
    expect(created).toHaveLength(3);
  });
});
