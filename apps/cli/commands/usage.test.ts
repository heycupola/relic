import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { ProjectUsage, RetirePlan, UsageApi } from "../lib/usage";
import {
  type KeyStep,
  type UsageDeps,
  type UsageOptions,
  usageApp,
  usageConfirm,
  usageKey,
  usageOverview,
  usageQuiet,
  usageRecording,
  usageRetire,
  usageUnread,
} from "./usage";

const DAY = 86_400_000;
const NOW = Date.now();
const today = Math.floor(NOW / DAY) * DAY;

type Consumer = ProjectUsage["consumers"][number];
const place = (id: string, over: Partial<Consumer> = {}) =>
  ({
    id,
    kind: "repository",
    name: "heycupola/fono",
    device: "cans-macbook",
    userEmail: "can@cupola.example",
    serviceAccounts: [],
    state: "active",
    confirmed: false,
    suggestedState: "active",
    usedAfterRetirement: false,
    confirmedAt: null,
    firstSeenAt: NOW - 90 * DAY,
    lastSeenAt: NOW,
    ...over,
  }) as Consumer;
const deploy = { id: "sa_1", name: "deploy", isActive: true } as Consumer["serviceAccounts"][0];

const key = (name: string, uses: [string, number][], over = {}) => ({
  secretId: name,
  key: name,
  environment: "production",
  folder: null,
  uses: uses.map(([consumerId, days]) => ({ consumerId, lastReadAt: today - days * DAY })),
  unread: false,
  ...over,
});

const USAGE = {
  projectName: "cupola",
  recording: { enabled: true, since: NOW - 90 * DAY, canChange: true, organizationName: "Cupola" },
  canConfirm: true,
  canRetire: true,
  consumers: [
    place("c_mac"),
    place("c_ci", {
      kind: "ci",
      device: null,
      userEmail: null,
      serviceAccounts: [deploy],
      lastSeenAt: NOW - DAY,
    }),
    place("c_yep", { name: "heycupola/yep", state: "quiet", lastSeenAt: NOW - 40 * DAY }),
  ],
  keys: [
    key("DATABASE_URL", [
      ["c_mac", 0],
      ["c_yep", 40],
    ]),
    key("OLD_KEY", [], { unread: true }),
    key("STRIPE_SECRET_KEY", [
      ["c_mac", 3],
      ["c_ci", 1],
    ]),
  ],
  unread: { afterDays: 60, readyAt: NOW - 30 * DAY },
  olderClientSeenAt: null,
} as unknown as ProjectUsage;

const PLAN = {
  consumers: USAGE.consumers.slice(0, 2),
  canRetire: true,
  retiredAt: null,
  serviceAccounts: [{ id: "sa_1", name: "deploy", alsoUsedBy: [] }],
  previews: [],
  grants: [],
  keys: [
    {
      secretId: "STRIPE_SECRET_KEY",
      key: "STRIPE_SECRET_KEY",
      environment: "production",
      folder: null,
      onlyHere: true,
      alsoUsedBy: [],
      status: "open",
    },
    {
      secretId: "DATABASE_URL",
      key: "DATABASE_URL",
      environment: "production",
      folder: null,
      onlyHere: false,
      alsoUsedBy: [{ ...USAGE.consumers[2]!, lastReadAt: today - 40 * DAY }],
      status: "open",
    },
  ],
  recordingEnabled: true,
  recordingSince: NOW - 90 * DAY,
  isRecordComplete: true,
  olderClientSeenAt: null,
} as unknown as RetirePlan;

let lines: string[];
let spies: { mockRestore(): void }[];
beforeEach(() => {
  lines = [];
  const capture = (...args: unknown[]) => void lines.push(args.join(" "));
  spies = [
    spyOn(console, "log").mockImplementation(capture),
    spyOn(console, "error").mockImplementation(capture),
  ];
});
afterEach(() => {
  for (const spy of spies) spy.mockRestore();
});
const text = () => Bun.stripANSI(lines.join("\n"));
const json = () => JSON.parse(lines.join("\n"));

function setup(
  over: {
    usage?: Partial<ProjectUsage>;
    plan?: Partial<RetirePlan>;
    yes?: boolean;
    steps?: KeyStep[];
  } = {},
) {
  const calls: unknown[][] = [];
  const steps = [...(over.steps ?? [])];
  const api: UsageApi = {
    load: async () => ({ ...USAGE, ...over.usage }),
    plan: async () => ({ ...PLAN, ...over.plan }),
    async retire(app, accounts, allowShared) {
      calls.push(["retire", app.places.map(({ id }) => id as string), accounts, allowShared]);
      return { retiredAt: NOW, revoked: accounts.map(() => "deploy"), previewsDeleted: [] };
    },
    async confirm(app, state) {
      calls.push(["confirm", app.places.map(({ id }) => id as string), state]);
    },
    async setRecording(projectId, enabled, deletes) {
      calls.push(["recording", projectId, enabled, deletes]);
    },
  };
  const deps: UsageDeps = {
    api: () => api,
    hasActiveSession: async () => true,
    resolveProjectId: async () => "project",
    isInteractive: () => over.yes !== undefined,
    confirm: async (message) => {
      calls.push(["ask", message]);
      return over.yes ?? false;
    },
    chooseStep: async () => steps.shift() ?? "stop",
    openUrl: async (url) => void calls.push(["open", url]),
    exit: async (code) => {
      calls.push(["exit", code]);
      return undefined as never;
    },
  };
  return { deps, calls };
}
const JSON_MODE: UsageOptions = { json: true };

describe("the four questions", () => {
  test("lists each app once, with every place it runs in", async () => {
    await usageOverview({}, setup().deps);
    expect(text()).toMatch(/APP +WHERE +STATE +LAST READ +KEYS/);
    expect(text()).toMatch(/heycupola\/fono +cans-macbook, CI +active .* 2\n/);
    expect(text()).toMatch(/heycupola\/yep +cans-macbook +quiet\? /);
    expect(text()).toContain("Nobody read 1 key for 60 days");
  });

  test("who uses a key", async () => {
    await usageKey("database_url", {}, setup().deps);
    expect(text()).toMatch(/production +heycupola\/fono .* today/);
    expect(text()).toMatch(/production +heycupola\/yep .* 40 days ago/);
  });

  test("what an app uses", async () => {
    await usageApp("fono", {}, setup().deps);
    expect(text()).toMatch(/STRIPE_SECRET_KEY +production +1 day ago/);
    expect(text()).not.toContain("OLD_KEY");
  });

  test("which keys nobody read, or when that can be said", async () => {
    await usageUnread({}, setup().deps);
    expect(text()).toContain("OLD_KEY");
    lines = [];
    const readyAt = NOW + 5 * DAY;
    const { deps } = setup({ usage: { keys: [], unread: { afterDays: 60, readyAt } } });
    await usageUnread({}, deps);
    expect(text()).toContain(new Date(readyAt).toISOString().slice(0, 10));
  });

  test("which apps went quiet", async () => {
    await usageQuiet({}, setup().deps);
    expect(text()).toContain("heycupola/yep");
    expect(text()).not.toContain("heycupola/fono");
  });

  test("says what the record can miss", async () => {
    await usageOverview({}, setup({ usage: { olderClientSeenAt: NOW } }).deps);
    expect(text()).toContain("older Relic version");
    const recording = { ...USAGE.recording, enabled: false };
    await usageOverview({}, setup({ usage: { recording } }).deps);
    expect(text()).toContain("Recording is off");
  });

  test("has every answer as JSON", async () => {
    await usageOverview(JSON_MODE, setup().deps);
    expect(json()).toMatchObject({
      projectId: "project",
      recording: { enabled: true },
      apps: [
        { name: "heycupola/fono", places: [{ id: "c_mac" }, { id: "c_ci" }], keys: [{}, {}] },
        { name: "heycupola/yep", state: "quiet", confirmed: false },
      ],
      unreadKeys: [{ key: "OLD_KEY", environment: "production", folder: null }],
    });
    lines = [];
    await usageKey("STRIPE_SECRET_KEY", JSON_MODE, setup().deps);
    expect(json().keys[0].apps).toMatchObject([{ placeIds: ["c_mac", "c_ci"] }]);
  });

  test.each([
    ["an unknown app", () => usageApp("vane", JSON_MODE, setup().deps), "item_not_found"],
    ["an unknown key", () => usageKey("NOPE", JSON_MODE, setup().deps), "secret_not_found"],
    [
      "a missing login",
      () => usageOverview(JSON_MODE, { ...setup().deps, hasActiveSession: async () => false }),
      "not_logged_in",
    ],
  ])("reports %s", async (_, run, code) => {
    await run();
    expect(json().error.code).toBe(code);
  });

  test("asks for an ID when two apps have one name", async () => {
    const consumers = [place("a"), place("b", { name: "someone/fono" })];
    await usageApp("fono", JSON_MODE, setup({ usage: { consumers } }).deps);
    expect(json().error.message).toContain("heycupola/fono (a)");
  });
});

describe("relic usage confirm", () => {
  test("confirms all places, or the one with an ID", async () => {
    const { deps, calls } = setup();
    await usageConfirm("fono", "quiet", {}, deps);
    await usageConfirm("c_ci", "active", {}, deps);
    expect(calls).toEqual([
      ["confirm", ["c_mac", "c_ci"], "quiet"],
      ["confirm", ["c_ci"], "active"],
    ]);
  });

  test("leaves retiring to its own command, and asks before it brings an app back", async () => {
    const retired = setup({ usage: { consumers: [place("a", { state: "retired" })] } });
    await usageConfirm("fono", "retired", JSON_MODE, retired.deps);
    expect(json().error.message).toContain("relic usage retire");
    await usageConfirm("fono", "active", {}, retired.deps);
    expect(retired.calls).toEqual([
      ["exit", 1],
      ["exit", 1],
    ]);
  });
});

describe("relic usage retire", () => {
  test("shows what stops, what doesn't and which keys are left, and changes nothing", async () => {
    const { deps, calls } = setup();
    await usageRetire("fono", { dryRun: true }, deps);
    expect(text()).toContain("service account deploy");
    expect(text()).toContain("can@cupola.example: the account keeps its access");
    expect(text()).toMatch(/only this app read\n +STRIPE_SECRET_KEY \(production\)\n/);
    expect(text()).toContain("DATABASE_URL (production): also read by heycupola/yep 40 days ago");
    expect(calls).toEqual([]);
  });

  test("doesn't claim more than the record knows", async () => {
    const { deps } = setup({ plan: { isRecordComplete: false, olderClientSeenAt: NOW } });
    await usageRetire("fono", { dryRun: true }, deps);
    expect(text()).toContain("only this app read so far");
    expect(text()).toContain("another user of these keys can be missing");
    expect(text()).toContain("older Relic version");
  });

  test("retires after a yes, then goes through the keys at their providers", async () => {
    const { deps, calls } = setup({ yes: true, steps: ["open", "next"] });
    await usageRetire("fono", {}, deps);
    expect(calls).toEqual([
      ["ask", "Retire heycupola/fono?"],
      ["retire", ["c_mac", "c_ci"], ["sa_1"], false],
      ["open", "https://dashboard.stripe.com/apikeys"],
    ]);
    expect(text()).toContain("relic secrets delete STRIPE_SECRET_KEY -e production");
    expect(text()).toContain("--provider stripe");
    expect(text()).not.toContain("1/2");
  });

  test("changes nothing after a no, or without a terminal and --yes", async () => {
    const no = setup({ yes: false });
    await usageRetire("fono", {}, no.deps);
    expect(no.calls).toEqual([["ask", "Retire heycupola/fono?"]]);
    const script = setup();
    await usageRetire("fono", {}, script.deps);
    expect(script.calls).toEqual([["exit", 1]]);
  });

  test("keeps a shared service account unless told otherwise", async () => {
    const alsoUsedBy = [{ ...USAGE.consumers[2]!, lastReadAt: NOW }];
    const serviceAccounts = [{ ...PLAN.serviceAccounts[0]!, alsoUsedBy }];
    const { deps, calls } = setup({ plan: { serviceAccounts } });
    await usageRetire("fono", { json: true, yes: true }, deps);
    await usageRetire("fono", { json: true, yes: true, includeShared: true }, deps);
    expect(calls.map((call) => call.slice(2))).toEqual([
      [[], false],
      [["sa_1"], true],
    ]);
  });

  test("goes on with the keys of an app that is retired already", async () => {
    const { deps, calls } = setup({
      yes: true,
      steps: ["next"],
      plan: { retiredAt: NOW - DAY, serviceAccounts: [] },
    });
    await usageRetire("fono", {}, deps);
    expect(calls).toEqual([]);
    expect(text()).toContain("1/1 STRIPE_SECRET_KEY");
  });

  test("is for people who manage the project", async () => {
    const { deps } = setup({ plan: { canRetire: false } });
    await usageRetire("fono", { json: true, yes: true }, deps);
    expect(json().error.code).toBe("permission_denied");
  });
});

describe("relic usage recording", () => {
  test("names everything it covers and asks before it stops", async () => {
    const { deps, calls } = setup({ yes: true });
    await usageRecording("off", { deleteRecords: true }, deps);
    await usageRecording("on", {}, deps);
    expect(calls).toEqual([
      ["ask", "Stop recording for all projects of Cupola and delete the record?"],
      ["recording", "project", false, true],
      ["recording", "project", true, false],
    ]);
  });
});
