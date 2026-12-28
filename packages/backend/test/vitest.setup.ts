/// <reference types="vite/client" />

import { vi } from "vitest";

// Mock rate limiter modules
vi.mock("../convex/rateLimiter", () => ({
  rateLimiter: {
    limit: vi.fn(() => Promise.resolve({ ok: true, retryAfter: 0 })),
    check: vi.fn(() => Promise.resolve({ ok: true, retryAfter: 0 })),
    reset: vi.fn(() => Promise.resolve(undefined)),
  },
}));

vi.mock("../convex/lib/rateLimit", () => ({
  checkRateLimit: vi.fn(() => Promise.resolve()),
}));

vi.mock("@convex-dev/rate-limiter/convex.config", () => ({
  default: {},
}));

// Mock Resend SDK
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: {
      send: vi.fn().mockResolvedValue({ data: { id: "mock-email-id" }, error: null }),
    },
  })),
}));

// Mock Resend component
vi.mock("../convex/resend", () => ({
  getResendSdk: vi.fn().mockReturnValue({
    emails: {
      send: vi.fn().mockResolvedValue({ data: { id: "mock-email-id" }, error: null }),
    },
  }),
  resend: {
    sendEmailManually: vi.fn().mockResolvedValue("mock-email-id"),
  },
  sendEmail: vi.fn().mockResolvedValue({ emailId: "mock-email-id" }),
  sendEmailDirect: vi.fn().mockResolvedValue({ emailId: "mock-email-id" }),
}));

const { _mockBilling } = vi.hoisted(() => {
  type Customer = {
    hasActivePro: boolean;
    hasActiveTeam?: boolean;
    teamTrialEndsAt?: number;
    teamSeats?: number;
    planId?: string;
    trialEndsAt?: number;
    isProCancelled?: boolean;
    isProPastDue?: boolean;
    usage: Record<string, number>;
  };

  class MockBilling {
    customers = new Map<string, Customer>();
    checkouts: { customerId: string; planId: string; trial: boolean; seats?: number }[] = [];
    cancelled: { customerId: string; planId: string }[] = [];
    tracked: { customerId: string; featureId: string; value: number }[] = [];
    failCancellation = false;

    private customer(id: string): Customer {
      let customer = this.customers.get(id);
      if (!customer) {
        customer = { hasActivePro: false, usage: { projects: 0, additional_shares: 0 } };
        this.customers.set(id, customer);
      }
      return customer;
    }

    setPro(
      customerId: string,
      hasActivePro: boolean,
      subscription: Pick<
        Customer,
        "planId" | "trialEndsAt" | "isProCancelled" | "isProPastDue"
      > = {},
    ) {
      Object.assign(this.customer(customerId), {
        planId: undefined,
        trialEndsAt: undefined,
        isProCancelled: undefined,
        isProPastDue: undefined,
        ...subscription,
        hasActivePro,
      });
    }

    setTeam(customerId: string, hasActiveTeam: boolean, trialEndsAt?: number) {
      const customer = this.customer(customerId);
      customer.hasActiveTeam = hasActiveTeam;
      customer.teamTrialEndsAt = trialEndsAt;
      customer.teamSeats ??= 3;
    }

    getTeamSeats(customerId: string): number | undefined {
      return this.customer(customerId).teamSeats;
    }

    getUsage(customerId: string, featureId: string): number {
      return this.customer(customerId).usage[featureId] ?? 0;
    }

    reset() {
      this.customers.clear();
      this.tracked = [];
      this.checkouts = [];
      this.cancelled = [];
      this.failCancellation = false;
    }

    api = {
      getSnapshot: async ({ id }: { id: string }) => {
        const customer = this.customer(id);
        const {
          hasActivePro,
          hasActiveTeam = false,
          teamTrialEndsAt,
          teamSeats,
          planId,
          trialEndsAt,
          isProCancelled,
          isProPastDue,
        } = customer;
        return hasActivePro
          ? {
              hasActivePro,
              hasActiveTeam,
              teamTrialEndsAt,
              teamSeats,
              planId,
              trialEndsAt,
              isProCancelled,
              usage: { ...customer.usage },
            }
          : {
              hasActivePro,
              hasActiveTeam,
              teamTrialEndsAt,
              teamSeats,
              isProPastDue,
              usage: { ...customer.usage },
            };
      },
      track: async (customerId: string, featureId: string, value: number) => {
        const customer = this.customer(customerId);
        customer.usage[featureId] = (customer.usage[featureId] ?? 0) + value;
        this.tracked.push({ customerId, featureId, value });
      },
      createProCheckoutUrl: async (
        { id }: { id: string },
        options: { planId: string; trial: boolean },
      ) => {
        this.checkouts.push({ customerId: id, ...options });
        return `https://checkout.withrelic.com/mock/${id}`;
      },
      createPortalUrl: async (customerId: string) =>
        `https://billing.withrelic.com/mock/${customerId}`,
      createTeamCheckoutUrl: async (
        { id }: { id: string },
        { trial, seats }: { trial: boolean; seats: number },
      ) => {
        this.checkouts.push({ customerId: id, planId: "team", trial, seats });
        return `https://checkout.withrelic.com/mock/${id}`;
      },
      setTeamSeats: async (customerId: string, seats: number) => {
        this.customer(customerId).teamSeats = seats;
      },
      cancelImmediately: async (customerId: string, planId: string) => {
        this.cancelled.push({ customerId, planId });
        if (this.failCancellation) {
          throw new Error("Autumn unavailable");
        }
        this.customer(customerId).hasActivePro = false;
        this.customer(customerId).hasActiveTeam = false;
      },
    };
  }

  return { _mockBilling: new MockBilling() };
});

// biome-ignore lint/suspicious/noExplicitAny: Test mock needs to be accessible via globalThis
(globalThis as any).__mockBilling = _mockBilling;

vi.mock("../convex/lib/autumn", () => ({ autumnApi: _mockBilling.api }));
