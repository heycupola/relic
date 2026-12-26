import { describe, expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import {
  buildTimelineJson,
  createTimelineApi,
  MAX_TIMELINE_RESTORE,
  parseAtTimestamp,
  parseRestoreList,
  renderRestoreReview,
  renderTimelinePlan,
  resolveRestoreSelection,
  summarizeTimeline,
  TimelineAccessError,
  type TimelineItem,
  type TimelinePlan,
  type TimelineVersion,
  type WithClient,
} from "./timeline";
import { capturePrinter } from "./ui.capture";

const AT = Date.UTC(2026, 11, 1, 9, 30);
const NOW = AT + 3 * 24 * 60 * 60 * 1000;

function version(overrides: Partial<TimelineVersion> = {}): TimelineVersion {
  return {
    version: 1,
    replacedAt: AT + 60_000,
    changeType: "updated",
    scope: "shared",
    valueType: "string",
    restorable: true,
    ...overrides,
  };
}

function item(overrides: Partial<TimelineItem>): TimelineItem {
  return {
    secretId: `secret_${overrides.key ?? "X"}`,
    key: "X",
    keyAtTarget: overrides.key ?? "X",
    status: "unchanged",
    isDeleted: false,
    scope: "shared",
    valueType: "string",
    revision: "1000",
    target: null,
    changes: [],
    restorable: false,
    blockedReason: null,
    unavailableReason: null,
    versionHints: [],
    ...overrides,
  };
}

function plan(items: TimelineItem[], overrides: Partial<TimelinePlan> = {}): TimelinePlan {
  return {
    projectId: "proj_1",
    environmentId: "env_1",
    environmentName: "production",
    folderId: null,
    folderName: null,
    at: AT,
    generatedAt: NOW,
    keyVersion: 1,
    retentionLimit: 10,
    historyPurgedAt: null,
    canRestore: true,
    items,
    ...overrides,
  };
}

const ITEMS: TimelineItem[] = [
  item({
    key: "API_URL",
    status: "changed",
    target: version({ version: 4 }),
    changes: ["value", "valueType"],
    restorable: true,
  }),
  item({
    key: "OLD_TOKEN",
    status: "removed",
    isDeleted: true,
    target: version({ version: 2, changeType: "deleted" }),
    restorable: true,
  }),
  item({
    key: "TOKEN",
    status: "changed",
    scope: "client",
    target: version({ version: 3, scope: "server", restorable: false }),
    changes: ["scope"],
    blockedReason: "scope_change",
  }),
  item({
    key: "DB_URL",
    keyAtTarget: "DATABASE_URL",
    status: "renamed",
    target: version({ restorable: false }),
    blockedReason: "renamed",
  }),
  item({
    key: "STRIPE_KEY",
    keyAtTarget: null,
    status: "unavailable",
    blockedReason: "unavailable",
    unavailableReason: "pruned",
    versionHints: [version({ version: 7 }), version({ version: 8, restorable: false })],
  }),
  item({ key: "NEW_FLAG", keyAtTarget: null, status: "added", blockedReason: "would_delete" }),
  item({ key: "STABLE", status: "unchanged" }),
];

describe("parseAtTimestamp", () => {
  test("accepts UTC and offset times with optional seconds and milliseconds", () => {
    expect(parseAtTimestamp("2026-12-01T09:30:00Z", NOW)).toBe(AT);
    expect(parseAtTimestamp("2026-12-01T09:30Z", NOW)).toBe(AT);
    expect(parseAtTimestamp(" 2026-12-01t12:30:00.000+03:00 ", NOW)).toBe(AT);
    expect(parseAtTimestamp("2026-12-01T04:00:00.5-05:30", NOW)).toBe(AT + 500);
  });

  test("rejects times without a timezone, impossible dates and the future", () => {
    for (const input of ["2026-12-01T09:30:00", "2026-12-01", "yesterday", "1733045400000"]) {
      expect(() => parseAtTimestamp(input, NOW)).toThrow("timezone");
    }
    for (const input of [
      "2026-02-30T00:00:00Z",
      "2026-12-01T24:00:00Z",
      "2026-12-01T09:30:00+24:00",
    ]) {
      expect(() => parseAtTimestamp(input, NOW)).toThrow("not a valid time");
    }
    expect(() => parseAtTimestamp("2026-12-05T00:00:00Z", NOW)).toThrow("in the past");
  });
});

describe("parseRestoreList", () => {
  test("parses names and explicit versions", () => {
    expect(parseRestoreList("API_URL, OLD_TOKEN,STRIPE_KEY@v7, X@3")).toEqual([
      { key: "API_URL", version: null },
      { key: "OLD_TOKEN", version: null },
      { key: "STRIPE_KEY", version: 7 },
      { key: "X", version: 3 },
    ]);
  });

  test("rejects empty entries, wildcards, duplicates, bad versions and oversize lists", () => {
    expect(() => parseRestoreList("A,,B")).toThrow("comma-separated");
    expect(() => parseRestoreList("")).toThrow("comma-separated");
    expect(() => parseRestoreList("DB_*")).toThrow("wildcards");
    expect(() => parseRestoreList("A,A@2")).toThrow("more than once");
    expect(() => parseRestoreList("A@latest")).toThrow("KEY@<version>");
    expect(() => parseRestoreList("@3")).toThrow("KEY@<version>");
    const many = Array.from({ length: MAX_TIMELINE_RESTORE + 1 }, (_, i) => `K${i}`).join(",");
    expect(() => parseRestoreList(many)).toThrow("at most");
  });
});

describe("resolveRestoreSelection", () => {
  const current = plan(ITEMS);

  test("selects the reconstructed version for changed and removed secrets", () => {
    expect(
      resolveRestoreSelection(current, [
        { key: "API_URL", version: null },
        { key: "OLD_TOKEN", version: null },
      ]),
    ).toEqual([
      {
        secretId: "secret_API_URL",
        key: "API_URL",
        version: 4,
        revision: "1000",
        explicit: false,
        wasDeleted: false,
      },
      {
        secretId: "secret_OLD_TOKEN",
        key: "OLD_TOKEN",
        version: 2,
        revision: "1000",
        explicit: false,
        wasDeleted: true,
      },
    ]);
  });

  test("allows explicit versions only where the state is unavailable", () => {
    expect(resolveRestoreSelection(current, [{ key: "STRIPE_KEY", version: 7 }])).toEqual([
      expect.objectContaining({ key: "STRIPE_KEY", version: 7, explicit: true }),
    ]);
    expect(() => resolveRestoreSelection(current, [{ key: "STRIPE_KEY", version: null }])).toThrow(
      /unavailable.*STRIPE_KEY@<version>.*retained: v7/,
    );
    expect(() => resolveRestoreSelection(current, [{ key: "STRIPE_KEY", version: 8 }])).toThrow(
      "Cannot restore STRIPE_KEY@v8",
    );
    expect(() => resolveRestoreSelection(current, [{ key: "API_URL", version: 2 }])).toThrow(
      "is known",
    );
  });

  test("refuses additions, renames, scope changes, unchanged and unknown names", () => {
    const cases: Array<[string, string]> = [
      ["NEW_FLAG", "never deletes"],
      ["DB_URL", "renamed from DATABASE_URL"],
      ["DATABASE_URL", "renamed from DATABASE_URL"],
      ["TOKEN", "never changes scope"],
      ["STABLE", "unchanged"],
      ["MISSING", "is not in production"],
    ];
    for (const [key, message] of cases) {
      expect(() => resolveRestoreSelection(current, [{ key, version: null }])).toThrow(message);
    }
  });

  test("refuses read-only plans before matching anything", () => {
    const restore = () =>
      resolveRestoreSelection(plan(ITEMS, { canRestore: false }), [
        { key: "API_URL", version: null },
      ]);
    expect(restore).toThrow("Only the project owner");
    expect(restore).toThrow(TimelineAccessError);
  });
});

describe("plan output", () => {
  function printed(render: (to: ReturnType<typeof capturePrinter>["to"]) => void): string[] {
    const { lines, to } = capturePrinter();
    render(to);
    return lines;
  }

  test("lists differences by name, hides unchanged rows and suggests a restore", () => {
    const lines = printed((to) => renderTimelinePlan(plan(ITEMS), NOW, to));
    const text = lines.join("\n");

    expect(lines[0]).toMatch(/^STATUS\s+KEY\s+AT TARGET\s+RESTORE\s+NOTE$/);
    expect(lines.find((l) => l.includes("API_URL"))).toMatch(
      /changed\s+API_URL\s+v4\s+yes\s+value, type changed/,
    );
    expect(lines.find((l) => l.includes("OLD_TOKEN"))).toMatch(/removed\s+OLD_TOKEN\s+v2\s+yes/);
    expect(lines.find((l) => l.includes("STRIPE_KEY "))).toMatch(
      /unavailable\s+STRIPE_KEY\s+unknown\s+explicit\s+older versions were dropped.*retained: v7$/,
    );
    expect(lines.find((l) => l.includes("NEW_FLAG"))).toMatch(/added\s+NEW_FLAG\s+absent\s+no/);
    expect(text).not.toContain("STABLE");
    expect(text).toContain(
      "2 changed · 1 removed · 1 renamed · 1 unavailable · 1 added · 1 unchanged in production since 2026-12-01T09:30:00.000Z (3d ago)",
    );
    expect(text).toContain(
      "relic timeline -e production --at 2026-12-01T09:30:00.000Z --restore API_URL,OLD_TOKEN",
    );
    expect(text).toContain("--restore KEY@<version>");
  });

  test("says when nothing differs and when the caller is read-only", () => {
    const readOnly = plan([item({ key: "STABLE" })], { canRestore: false, folderName: "db" });
    const lines = printed((to) => renderTimelinePlan(readOnly, NOW, to));
    expect(lines).toEqual([
      expect.stringMatching(
        /^\S Nothing differs in "production\/db" since 2026-12-01T09:30:00\.000Z \(3d ago\)$/,
      ),
      "  1 unchanged",
      "Read-only. Only the project owner can restore secrets.",
    ]);
  });

  test("builds JSON with ISO times and no ids, revisions or values", () => {
    const json = buildTimelineJson(plan(ITEMS, { historyPurgedAt: AT - 1000 }));
    expect(json.at).toBe("2026-12-01T09:30:00.000Z");
    expect(json.historyPurgedAt).toBe(new Date(AT - 1000).toISOString());
    expect(json.summary).toEqual(summarizeTimeline(plan(ITEMS)));
    expect(json.secrets[0]).toEqual({
      key: "API_URL",
      keyAtTarget: "API_URL",
      status: "changed",
      isDeleted: false,
      scope: "shared",
      valueType: "string",
      changes: ["value", "valueType"],
      restorable: true,
      blockedReason: null,
      unavailableReason: null,
      target: { ...version({ version: 4 }), replacedAt: new Date(AT + 60_000).toISOString() },
      versionHints: [],
    });
    const serialized = JSON.stringify(json);
    expect(serialized).not.toMatch(/secret_|revision|encrypted/);
  });

  test("reviews the exact selection before restoring", () => {
    const selections = resolveRestoreSelection(plan(ITEMS), [
      { key: "API_URL", version: null },
      { key: "OLD_TOKEN", version: null },
      { key: "STRIPE_KEY", version: 7 },
    ]);
    const text = printed((to) => renderRestoreReview(plan(ITEMS), selections, to)).join("\n");
    expect(text).toMatch(/API_URL\s+v4\s+replace the current value/);
    expect(text).toMatch(/OLD_TOKEN\s+v2\s+recreate the deleted secret/);
    expect(text).toMatch(/STRIPE_KEY\s+v7\s+explicit version; not proven/);
    expect(text).toContain("In production, to the state at 2026-12-01T09:30:00.000Z");
    expect(text).toContain("restored together, or none are");
  });
});

describe("createTimelineApi", () => {
  function fakeClient(result: unknown) {
    const calls: Array<{ kind: string; name: string; args: unknown }> = [];
    const client = {
      query: async (ref: never, args: unknown) => {
        calls.push({ kind: "query", name: getFunctionName(ref), args });
        return result;
      },
      mutation: async (ref: never, args: unknown) => {
        calls.push({ kind: "mutation", name: getFunctionName(ref), args });
        return result;
      },
    };
    const withClient: WithClient = (fn) => fn(client as never);
    return { calls, withClient };
  }

  test("queries the plan with the parsed time", async () => {
    const fake = fakeClient(plan(ITEMS));
    const result = await createTimelineApi(fake.withClient).plan({
      projectId: "proj_1",
      environmentName: "production",
      at: AT,
    });
    expect(result.items).toHaveLength(ITEMS.length);
    expect(fake.calls).toEqual([
      {
        kind: "query",
        name: "timeline:getTimelinePlan",
        args: { projectId: "proj_1", environmentName: "production", at: AT },
      },
    ]);
  });

  test("restores with the plan's location, key version and revisions", async () => {
    const fake = fakeClient({
      restored: [
        {
          secretId: "secret_API_URL",
          key: "API_URL",
          version: 4,
          wasDeleted: false,
          explicit: false,
        },
      ],
    });
    const current = plan(ITEMS, { folderId: "folder_1", folderName: "db", keyVersion: 3 });
    const selections = resolveRestoreSelection(current, [{ key: "API_URL", version: null }]);
    const restored = await createTimelineApi(fake.withClient).restore(current, selections);

    expect(restored).toEqual([
      {
        secretId: "secret_API_URL",
        key: "API_URL",
        version: 4,
        wasDeleted: false,
        explicit: false,
      },
    ]);
    expect(fake.calls).toEqual([
      {
        kind: "mutation",
        name: "timeline:restoreTimelineSelection",
        args: {
          projectId: "proj_1",
          environmentId: "env_1",
          folderId: "folder_1",
          at: AT,
          expectedKeyVersion: 3,
          selections: [
            { secretId: "secret_API_URL", version: 4, revision: "1000", explicit: false },
          ],
        },
      },
    ]);
  });
});
