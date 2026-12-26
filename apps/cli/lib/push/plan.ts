import * as ui from "../ui";
import type { RemoteSecret } from "./types";

export interface PushPlan {
  add: string[];
  update: string[];
  unchanged: string[];
  remove: string[];
}

export function computePlan(
  local: Record<string, string>,
  remote: RemoteSecret[],
  prune: boolean,
): PushPlan {
  const remoteByName = new Map<string, RemoteSecret>();
  for (const entry of remote) {
    const existing = remoteByName.get(entry.name);
    if (!existing) {
      remoteByName.set(entry.name, entry);
    } else if (existing.value !== entry.value) {
      remoteByName.set(entry.name, { name: entry.name });
    }
  }

  const plan: PushPlan = { add: [], update: [], unchanged: [], remove: [] };

  for (const name of Object.keys(local).sort()) {
    const existing = remoteByName.get(name);
    if (!existing) {
      plan.add.push(name);
    } else if (existing.value !== undefined && existing.value === local[name]) {
      plan.unchanged.push(name);
    } else {
      plan.update.push(name);
    }
  }

  if (prune) {
    plan.remove = [...remoteByName.keys()].filter((name) => !(name in local)).sort();
  }

  return plan;
}

export function hasChanges(plan: PushPlan): boolean {
  return plan.add.length + plan.update.length + plan.remove.length > 0;
}

export function secretsToWrite(
  local: Record<string, string>,
  plan: PushPlan,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of [...plan.add, ...plan.update]) {
    result[name] = local[name] as string;
  }
  return result;
}

/** Every name with what happens to it, then one line that counts them and says where they go. */
export function renderPlan(
  plan: PushPlan,
  context: { label: string; destination: string; profile?: string },
  to: ui.Printer = ui.out,
): void {
  const rows = [
    ...plan.add.map((name) => [name, "add"]),
    ...plan.update.map((name) => [name, "update"]),
    ...plan.remove.map((name) => [name, "remove"]),
    ...plan.unchanged.map((name) => [name, "unchanged"]),
  ];
  if (rows.length === 0) {
    const profile = context.profile ? `, profile "${context.profile}"` : "";
    to.note(`No secrets to push to ${context.label} "${context.destination}"${profile}`);
    return;
  }
  const profile = context.profile ? `, profile ${context.profile}` : "";
  const where = `${context.label} ${context.destination}${profile}`;

  to.table([{ header: "NAME" }, { header: "CHANGE" }], rows);
  to.blank();

  const counts = [
    [plan.add.length, "to add"],
    [plan.update.length, "to update"],
    [plan.remove.length, "to remove"],
    [plan.unchanged.length, "unchanged"],
  ] as const;
  const summary = counts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`);
  to.hint(`${summary.join(" · ")} in ${where}`);
}

const MIN_REDACT_LENGTH = 4;

/** Scrubs secret values out of text that came back from a platform before it is printed. */
export function redact(text: string, values: Iterable<string>): string {
  const variants: string[] = [];
  for (const value of values) {
    variants.push(value, JSON.stringify(value).slice(1, -1));
  }

  const sorted = [...new Set(variants)]
    .filter((value) => value.length >= MIN_REDACT_LENGTH)
    .sort((a, b) => b.length - a.length);

  let result = text;
  for (const value of sorted) {
    result = result.split(value).join("[redacted]");
  }
  return result;
}

const PRODUCTION_LIKE_PATTERN = /(^|[-_.\s])(prod|production|live|main|master)($|[-_.\s])/i;

export function isProductionLikeName(name: string | undefined): boolean {
  if (!name) return false;
  return PRODUCTION_LIKE_PATTERN.test(name);
}
