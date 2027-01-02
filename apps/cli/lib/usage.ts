import {
  api,
  groupUsageApps,
  type Id,
  keyProviderOf,
  keysOfUsageApp,
  type UsageApp,
} from "@repo/backend";
import {
  type ProjectUsage,
  type UsageConsumer,
  type UsageKey,
  usageAppName,
  usageNeedsAttention,
  usagePlaceLabel,
  usageStateLabel,
} from "@repo/tui/utils/usage";
import type { ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import pc from "picocolors";
import { formatRelativeTime } from "./history";
import type { JsonErrorCode } from "./json";
import { type Column, formatTable, plural } from "./ui";

export type { ProjectUsage } from "@repo/tui/utils/usage";
export type RetirePlan = FunctionReturnType<typeof api.usage.getRetirePlan>;
export type RetireKey = RetirePlan["keys"][number];
export type App = UsageApp<UsageConsumer>;

export class UsageError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "invalid_option",
  ) {
    super(message);
  }
}

export interface UsageApi {
  load(projectId: string): Promise<ProjectUsage>;
  plan(app: App): Promise<RetirePlan>;
  retire(
    app: App,
    serviceAccountIds: string[],
    allowShared: boolean,
  ): Promise<FunctionReturnType<typeof api.usage.retireConsumer>>;
  confirm(app: App, state: "active" | "quiet"): Promise<void>;
  setRecording(projectId: string, enabled: boolean, deleteRecords: boolean): Promise<void>;
}

const idsOf = (app: App): string[] => app.places.map((place) => place.id);

export function createUsageApi(
  withClient: <T>(fn: (client: ConvexHttpClient) => Promise<T>) => Promise<T>,
): UsageApi {
  const project = (id: string) => id as Id<"project">;
  return {
    load: (id) =>
      withClient((client) => client.query(api.usage.getProjectUsage, { projectId: project(id) })),
    plan: (app) =>
      withClient((client) => client.query(api.usage.getRetirePlan, { consumerIds: idsOf(app) })),
    retire: (app, serviceAccountIds, allowShared) =>
      withClient((client) =>
        client.mutation(api.usage.retireConsumer, {
          consumerIds: idsOf(app),
          serviceAccountIds: serviceAccountIds as Id<"serviceAccount">[],
          allowShared,
        }),
      ),
    confirm: async (app, state) => {
      await withClient((client) =>
        client.mutation(api.usage.confirmConsumerState, { consumerIds: idsOf(app), state }),
      );
    },
    setRecording: async (id, enabled, deleteRecords) => {
      await withClient((client) =>
        client.mutation(api.usage.setUsageRecording, {
          projectId: project(id),
          enabled,
          deleteRecords,
        }),
      );
    },
  };
}

const keyLocation = (key: { environment: string; folder: string | null }): string =>
  key.folder === null ? key.environment : `${key.environment}/${key.folder}`;

/** Finds an app by its name, the last part of its name, or the ID of one place. */
export function findApp(usage: ProjectUsage, query: string): App {
  const place = usage.consumers.find((consumer) => consumer.id === query);
  if (place) return groupUsageApps([place])[0]!;
  const wanted = query.toLowerCase();
  const apps = groupUsageApps(usage.consumers);
  const exact = apps.filter((app) => usageAppName(app).toLowerCase() === wanted);
  const found = exact.length
    ? exact
    : apps.filter((app) => usageAppName(app).toLowerCase().split("/").at(-1) === wanted);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) {
    throw new UsageError(
      `No app "${query}" in this project. List them with \`relic usage\`.`,
      "item_not_found",
    );
  }
  const choices = found.map((app) => `${usageAppName(app)} (${app.id})`).join(", ");
  throw new UsageError(`More than one app is named "${query}". Use the ID: ${choices}`);
}

export const quietApps = (usage: ProjectUsage): App[] =>
  groupUsageApps(usage.consumers).filter((app) => app.state === "quiet");

export const unreadKeys = (usage: ProjectUsage): UsageKey[] =>
  usage.keys.filter((key) => key.unread);

/** The places of an app in one line, without repeats. */
const placesOf = (app: App): string => [...new Set(app.places.map(usagePlaceLabel))].join(", ");

export function renderApps(usage: ProjectUsage, apps: readonly App[], now = Date.now()): string[] {
  const columns: Column[] = [
    { header: "APP" },
    { header: "WHERE", style: pc.dim },
    {
      header: "STATE",
      style: (cell, row) => (usageNeedsAttention(apps[row]!) ? pc.yellow(cell) : cell),
    },
    { header: "LAST READ", style: pc.dim },
    { header: "KEYS", align: "right" },
  ];
  return formatTable(
    columns,
    apps.map((app) => [
      usageAppName(app),
      placesOf(app),
      usageStateLabel(app),
      formatRelativeTime(app.lastSeenAt, now),
      String(keysOfUsageApp(app, usage.keys).length),
    ]),
  );
}

export function renderAppKeys(usage: ProjectUsage, app: App, now = Date.now()): string[] {
  return formatTable(
    [{ header: "KEY" }, { header: "ENVIRONMENT" }, { header: "LAST READ", style: pc.dim }],
    keysOfUsageApp(app, usage.keys).map((key) => [
      key.key,
      keyLocation(key),
      lastReadLabel(key.lastReadAt, now),
    ]),
  );
}

/** Reads are recorded by UTC day, so a time of day would be wrong. */
export function lastReadLabel(day: number, now = Date.now()): string {
  const days = Math.floor(now / 86_400_000) - Math.floor(day / 86_400_000);
  return days <= 0 ? "today" : `${plural(days, "day")} ago`;
}

interface KeyUse {
  key: UsageKey;
  app: App;
  lastReadAt: number;
}

export function findKeys(usage: ProjectUsage, name: string, environment?: string): UsageKey[] {
  const wanted = name.toLowerCase();
  const found = usage.keys.filter(
    (key) =>
      key.key.toLowerCase() === wanted &&
      (environment === undefined || key.environment.toLowerCase() === environment.toLowerCase()),
  );
  if (found.length === 0) {
    throw new UsageError(
      environment === undefined
        ? `Secret "${name}" not found in this project.`
        : `Secret "${name}" not found in ${environment}.`,
      "secret_not_found",
    );
  }
  return found;
}

export function usesOfKey(usage: ProjectUsage, key: UsageKey): KeyUse[] {
  return groupUsageApps(usage.consumers)
    .flatMap((app) =>
      keysOfUsageApp(app, [key]).map(({ lastReadAt }) => ({ key, app, lastReadAt })),
    )
    .sort((a, b) => b.lastReadAt - a.lastReadAt);
}

export function renderKeyUses(uses: readonly KeyUse[], now = Date.now()): string[] {
  return formatTable(
    [
      { header: "ENVIRONMENT" },
      { header: "APP" },
      { header: "WHERE", style: pc.dim },
      { header: "STATE" },
      { header: "LAST READ", style: pc.dim },
    ],
    uses.map(({ key, app, lastReadAt }) => [
      keyLocation(key),
      usageAppName(app),
      placesOf(app),
      usageStateLabel(app),
      lastReadLabel(lastReadAt, now),
    ]),
  );
}

export const renderKeys = (keys: readonly UsageKey[]): string[] =>
  formatTable(
    [{ header: "KEY" }, { header: "ENVIRONMENT" }],
    keys.map((key) => [key.key, keyLocation(key)]),
  );

const iso = (time: number | null): string | null =>
  time === null ? null : new Date(time).toISOString();
const isoDay = (time: number): string => new Date(time).toISOString().slice(0, 10);

export function appToJson(app: App, usage?: ProjectUsage) {
  return {
    name: app.name,
    state: app.state,
    confirmed: app.confirmed,
    usedAfterRetirement: app.usedAfterRetirement,
    lastReadAt: iso(app.lastSeenAt),
    places: app.places.map((place) => ({
      id: place.id,
      kind: place.kind,
      device: place.device,
      user: place.userEmail,
      serviceAccounts: place.serviceAccounts.map(({ name, isActive }) => ({ name, isActive })),
      state: place.state,
      confirmed: place.confirmed,
      firstReadAt: iso(place.firstSeenAt),
      lastReadAt: iso(place.lastSeenAt),
    })),
    ...(usage
      ? {
          keys: keysOfUsageApp(app, usage.keys).map((key) => ({
            ...keyToJson(key),
            lastReadOn: isoDay(key.lastReadAt),
          })),
        }
      : {}),
  };
}

export const keyToJson = (key: { key: string; environment: string; folder: string | null }) => ({
  key: key.key,
  environment: key.environment,
  folder: key.folder,
});

export function keyUsesToJson(usage: ProjectUsage, keys: readonly UsageKey[]) {
  return keys.map((key) => ({
    ...keyToJson(key),
    unread: key.unread,
    apps: usesOfKey(usage, key).map(({ app, lastReadAt }) => ({
      name: app.name,
      state: app.state,
      confirmed: app.confirmed,
      placeIds: idsOf(app),
      lastReadOn: isoDay(lastReadAt),
    })),
  }));
}

/** What every answer depends on: whether the record is on, since when, and what it can miss. */
export function recordToJson(usage: ProjectUsage) {
  return {
    recording: { enabled: usage.recording.enabled, since: iso(usage.recording.since) },
    unreadAfterDays: usage.unread.afterDays,
    unreadReadyAt: iso(usage.unread.readyAt),
    olderClientSeenAt: iso(usage.olderClientSeenAt),
  };
}

export function planToJson(app: App, plan: RetirePlan) {
  return {
    app: appToJson(app),
    retiredAt: iso(plan.retiredAt),
    serviceAccounts: plan.serviceAccounts.map(({ name, alsoUsedBy }) => ({
      name,
      alsoUsedBy: groupUsageApps(alsoUsedBy).map(usageAppName),
    })),
    previews: plan.previews,
    grants: plan.grants.map(({ id, environment, expiresAt }) => ({
      id,
      environment,
      expiresAt: iso(expiresAt),
    })),
    recordComplete: plan.isRecordComplete,
    recordingSince: iso(plan.recordingSince),
    olderClientSeenAt: iso(plan.olderClientSeenAt),
    keys: plan.keys.map((key) => {
      const provider = keyProviderOf(key.key);
      return {
        ...keyToJson(key),
        status: key.status,
        onlyThisApp: key.onlyHere,
        alsoUsedBy: key.alsoUsedBy.map((other) => ({
          name: usageAppName(groupUsageApps([other])[0]!),
          placeId: other.id,
          state: other.state,
          lastReadOn: isoDay(other.lastReadAt),
        })),
        provider: provider && { name: provider.name, url: provider.url ?? null },
      };
    }),
  };
}

const list = (items: readonly string[]): string => [...new Set(items)].join(", ");

/** What ends with the retirement, and what only a person can end. */
export function renderPlan(app: App, plan: RetirePlan, now = Date.now()): string[] {
  const lines: string[] = [];
  const section = (title: string, rows: string[]) => {
    if (rows.length === 0) return;
    if (lines.length > 0) lines.push("");
    lines.push(pc.bold(title), ...rows.map((row) => `  ${row}`));
  };

  section("Relic stops", [
    ...plan.serviceAccounts.map(({ name, alsoUsedBy }) =>
      alsoUsedBy.length === 0
        ? `service account ${name}`
        : `${pc.yellow(`service account ${name}, only with --include-shared`)}: also used by ${list(groupUsageApps(alsoUsedBy).map(usageAppName))}`,
    ),
    ...plan.previews.map((name) => `preview ${name}`),
  ]);

  const people = app.places.flatMap((place) =>
    place.userEmail && place.kind !== "preview" ? [place.userEmail] : [],
  );
  const platforms = app.places.filter((place) => place.kind === "platform");
  section("Relic can't stop", [
    ...(people.length > 0 ? [`${list(people)}: the account keeps its access to this project`] : []),
    ...platforms.map((place) => `${place.name}: the platform keeps its copies`),
    ...plan.grants.map(
      (grant) => `access grant for ${grant.environment}: end it with \`relic access revoke\``,
    ),
    "values that were already read, .env files and database leases",
  ]);

  const describe = (key: RetireKey) => {
    const place = `${key.key} (${keyLocation(key)})`;
    if (key.status !== "open") return pc.dim(`${place}: ${key.status}`);
    const others = key.alsoUsedBy.map(
      (other) =>
        `${usageAppName(groupUsageApps([other])[0]!)} ${lastReadLabel(other.lastReadAt, now)}`,
    );
    return others.length > 0 ? `${place}: also read by ${list(others)}` : place;
  };
  const own = plan.keys.filter((key) => key.onlyHere);
  section(
    plan.isRecordComplete ? "Keys that only this app read" : "Keys that only this app read so far",
    own.map(describe),
  );
  section(
    "Keys that another app read in the last 60 days",
    plan.keys.filter((key) => !key.onlyHere).map(describe),
  );

  const gaps = recordGaps(plan);
  if (gaps.length > 0) lines.push("", ...gaps.map((gap) => pc.yellow(gap)));
  return lines;
}

/** Why another user of a key could be missing here. */
export function recordGaps(
  record: Pick<
    RetirePlan,
    "isRecordComplete" | "recordingEnabled" | "recordingSince" | "olderClientSeenAt"
  >,
): string[] {
  const gaps: string[] = [];
  if (!record.recordingEnabled) {
    gaps.push("Recording is off, so another user of these keys can be missing.");
  } else if (!record.isRecordComplete) {
    gaps.push(
      `The record starts on ${isoDay(record.recordingSince)}, so another user of these keys can be missing.`,
    );
  }
  if (record.olderClientSeenAt !== null) {
    gaps.push("An older Relic version also reads this project. It doesn't report every run.");
  }
  return gaps;
}

/** What to do with one key, and the command for it in Relic. */
export function rotationSteps(key: RetireKey): { text: string; url?: string } {
  const provider = keyProviderOf(key.key);
  const at = `-e ${shellWord(key.environment)}${key.folder === null ? "" : ` -f ${shellWord(key.folder)}`}`;
  const where = provider ? `at ${provider.name}` : "at its provider";
  const replace = provider?.rotates
    ? `\`relic rotate ${key.key} --provider ${provider.rotates} ${at}\``
    : `\`relic secrets set ${key.key} ${at}\``;
  return {
    text: `Delete it ${where}, then \`relic secrets delete ${key.key} ${at}\`. To keep the key, replace it with ${replace}.`,
    url: provider?.url,
  };
}

const shellWord = (word: string): string =>
  /^[\w./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
