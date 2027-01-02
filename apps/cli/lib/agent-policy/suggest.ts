import type { AgentCommandRule, AgentPolicy } from "../../mcp/policy";
import { slugOf } from "../location";
import { bindingSource } from "../profiles";
import type { PolicyVersion } from "./history";
import type { PolicyReduction } from "./toml-edit";

const DAY_MS = 24 * 60 * 60_000;
export const WINDOW_DAYS = 30;
/** With fewer requests than this, a missing one says nothing. */
export const MIN_REQUESTS = 20;
/** How long a teammate can work with the file as it was before, or as it will be after, a commit. */
const DRIFT_MS = 7 * DAY_MS;

export const windowStart = (now: number): number => now - WINDOW_DAYS * DAY_MS;
/** A request at the start of the window can come from a version this much older. */
export const historyStart = (now: number): number => windowStart(now) - DRIFT_MS;

/** One request of an agent, as the server recorded it. */
export interface AgentRequest {
  requestedAt: number;
  environment: string | null;
  /** Null when the request can have had any key. */
  keys: readonly string[] | null;
  /** Position of the entry in the file of that moment, from 1. */
  rule: number | null;
}

/** Why an entry has no suggestion, or none about its keys. */
export type KeptReason = "changed" | "few_requests" | "in_use";

export interface EntryReport {
  /** Position in relic.toml, from 1. */
  entry: number;
  environment: string;
  /** Requests that belong to this entry without doubt. */
  requests: number;
  /** Requests that can belong to this entry or to another one. They count as use. */
  uncertain: number;
  /** Nobody asked for the entry, although agents asked for others. */
  unused: boolean;
  /** Keys that no request named, as written in the file. */
  unusedKeys: string[];
  /** The profile that gives the keys. Other commands can use it, so the diff leaves it alone. */
  profile: string | null;
  reason: KeptReason | null;
}

export interface PolicySuggestion {
  since: number;
  /** Requests in the window, with or without an entry. */
  requests: number;
  entries: EntryReport[];
  /** Environments that no entry would use anymore. */
  unusedEnvironments: string[];
  reduction: PolicyReduction;
}

const commandOf = (rule: AgentCommandRule) => JSON.stringify(rule.command);
const sameEnvironment = (a: string, b: string) => slugOf(a) === slugOf(b);

function inForce(versions: readonly PolicyVersion[], from: number, to: number): PolicyVersion[] {
  return versions.filter((version, index) => {
    const until = versions[index + 1]?.from ?? Number.POSITIVE_INFINITY;
    return version.from <= to && until > from;
  });
}

function bindingsOf(rule: AgentCommandRule) {
  return rule.selection.kind === "keys" ? rule.selection.bindings : rule.selection.profile.bindings;
}

/** Whether every version since `since` allowed the command there, with the key when one is given. */
function allowedSince(
  versions: readonly PolicyVersion[],
  since: number,
  rule: AgentCommandRule,
  source?: string,
): boolean {
  if (!versions[0] || versions[0].from > since) return false;
  return inForce(versions, since, Number.POSITIVE_INFINITY).every(({ policy }) =>
    policy?.rules.some(
      (other) =>
        commandOf(other) === commandOf(rule) &&
        sameEnvironment(other.environment, rule.environment) &&
        (source === undefined || bindingsOf(other).some((b) => bindingSource(b) === source)),
    ),
  );
}

/**
 * Finds what the policy allows and no agent asked for. The record has only the position of an
 * entry, so each request is matched with the file of its time. A request in doubt counts as
 * use of every entry it can belong to.
 */
export function suggestPolicy(
  policy: AgentPolicy,
  versions: readonly PolicyVersion[],
  requests: readonly AgentRequest[],
  now: number,
): PolicySuggestion {
  const since = windowStart(now);
  const recent = requests.filter(({ requestedAt }) => requestedAt >= since);
  const positions = new Map(policy.rules.map((rule, index) => [commandOf(rule), index]));
  const use = policy.rules.map(() => ({
    requests: 0,
    uncertain: 0,
    allKeys: false,
    keys: new Set<string>(),
  }));

  for (const request of recent) {
    const { rule: position, environment, requestedAt: at } = request;
    if (position === null || environment === null) continue;
    const commands = new Set<string>();
    for (const version of inForce(versions, at - DRIFT_MS, at + DRIFT_MS)) {
      const rule = version.policy?.rules[position - 1];
      if (rule && sameEnvironment(rule.environment, environment)) commands.add(commandOf(rule));
    }
    // No version explains the request, for example because it comes from another branch.
    const candidates =
      commands.size > 0
        ? [...commands].flatMap((command) => positions.get(command) ?? [])
        : policy.rules.flatMap((rule, index) =>
            sameEnvironment(rule.environment, environment) ? [index] : [],
          );
    for (const index of candidates) {
      const entry = use[index]!;
      if (commands.size === 1) entry.requests++;
      else entry.uncertain++;
      if (request.keys === null) entry.allKeys = true;
      for (const key of request.keys ?? []) entry.keys.add(key);
    }
  }

  const total = use.reduce((sum, entry) => sum + entry.requests, 0);
  const entries = policy.rules.map((rule, index): EntryReport => {
    const { requests: certain, uncertain, allKeys, keys } = use[index]!;
    const report: EntryReport = {
      entry: index + 1,
      environment: rule.environment,
      requests: certain,
      uncertain,
      unused: false,
      unusedKeys: [],
      profile: rule.selection.kind === "profile" ? rule.selection.profile.name : null,
      reason: null,
    };
    if (!allowedSince(versions, since, rule)) return { ...report, reason: "changed" };
    if (certain + uncertain === 0) {
      return total >= MIN_REQUESTS
        ? { ...report, unused: true }
        : { ...report, reason: "few_requests" };
    }
    if (certain < MIN_REQUESTS) return { ...report, reason: "few_requests" };

    const sources = [...new Set(bindingsOf(rule).map(bindingSource))];
    const unusedKeys = allKeys
      ? []
      : bindingsOf(rule)
          .filter(({ key }) => !keys.has(key))
          .map(bindingSource)
          .filter((source, at, all) => all.indexOf(source) === at)
          .filter((source) => allowedSince(versions, since, rule, source));
    // An entry needs a key. When agents only asked for others, the entry is wrong, not too wide.
    if (unusedKeys.length === 0 || unusedKeys.length === sources.length) {
      return { ...report, reason: "in_use" };
    }
    return { ...report, unusedKeys };
  });

  const kept = entries.filter(({ unused }) => !unused);
  const unusedEnvironments = new Map<string, string>();
  for (const { unused, environment } of entries) {
    if (unused && !kept.some((other) => sameEnvironment(other.environment, environment))) {
      unusedEnvironments.set(slugOf(environment), environment);
    }
  }
  return {
    since,
    requests: recent.length,
    entries,
    unusedEnvironments: [...unusedEnvironments.values()],
    reduction: {
      entries: entries.filter(({ unused }) => unused).map(({ entry }) => entry),
      keys: entries
        .filter(({ unusedKeys, profile }) => unusedKeys.length > 0 && profile === null)
        .map(({ entry, unusedKeys }) => ({ entry, sources: unusedKeys })),
    },
  };
}
