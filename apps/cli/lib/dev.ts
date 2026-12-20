import pc from "picocolors";
import { toTerminalText } from "./access-request";
import type { CollectedKeys, RequiredKeySource } from "./check";
import type { KeyLocation } from "./env-keys";
import { bindingSource, isSafeOutputKey, type ResolvedProfile } from "./profiles";

export const DEFAULT_DEV_ENVIRONMENT = "development";

export interface DevRequirement {
  /** Name the command reads; the profile output name when a profile is used. */
  name: string;
  key: string;
  folder?: string;
  locations: string[];
}

export interface DevPlan {
  projectId: string;
  environment: string;
  profile: string | null;
  sources: RequiredKeySource[];
  required: DevRequirement[];
  /** Required by the code but not mapped by the profile, so never delivered. */
  unmapped: string[];
  /** Names a child environment may not receive, e.g. PATH or NODE_OPTIONS. */
  reserved: string[];
  ignored: string[];
}

export interface DevMissing {
  name: string;
  source: string | null;
  reason: "absent" | "unmapped";
  locations: string[];
}

export interface DevReport {
  ok: boolean;
  projectId: string;
  environment: string;
  profile: string | null;
  sources: RequiredKeySource[];
  ignored: string[];
  reserved: string[];
  required: number;
  present: number;
  missing: DevMissing[];
}

function formatLocation(location: KeyLocation): string {
  return location.line ? `${location.file}:${location.line}` : location.file;
}

/** Maps the collected names to sources. Throws when nothing explicit is left to check. */
export function planDev(input: {
  projectId: string;
  environment: string;
  collected: CollectedKeys;
  isIgnored: (key: string) => boolean;
  folder?: string;
  profile?: ResolvedProfile;
}): DevPlan {
  const { collected, profile } = input;
  const outputs = new Map(profile?.bindings.map((binding) => [binding.as, binding]));
  const plan: DevPlan = {
    projectId: input.projectId,
    environment: input.environment,
    profile: profile?.name ?? null,
    sources: collected.sources,
    required: [],
    unmapped: [],
    reserved: [],
    ignored: [],
  };

  for (const name of [...collected.keys.keys()].sort()) {
    if (input.isIgnored(name)) {
      plan.ignored.push(name);
      continue;
    }
    if (!isSafeOutputKey(name)) {
      plan.reserved.push(name);
      continue;
    }
    const locations = [...new Set(collected.keys.get(name)!.map(formatLocation))];
    if (!profile) {
      plan.required.push({ name, key: name, folder: input.folder, locations });
      continue;
    }
    const binding = outputs.get(name);
    if (!binding) {
      plan.unmapped.push(name);
      continue;
    }
    plan.required.push({ name, key: binding.key, folder: binding.folder, locations });
  }

  if (plan.required.length === 0 && plan.unmapped.length === 0) {
    throw new Error(
      collected.sources.length === 0
        ? "No required keys found. Add a .env.example next to relic.toml, or use --scan."
        : "No required keys left to check after ignored and reserved names.",
    );
  }
  return plan;
}

/** Source folders in first-use order; `undefined` is the environment root. */
export function sourceFolders(plan: DevPlan): Array<string | undefined> {
  return [...new Set(plan.required.map((requirement) => requirement.folder))];
}

export function sourceKeys(plan: DevPlan): string[] {
  return [...new Set(plan.required.map((requirement) => requirement.key))].sort();
}

/** A delivery profile that projects exactly the required names, nothing else from a folder. */
export function toRunProfile(plan: DevPlan): ResolvedProfile {
  return {
    name: plan.profile ?? "dev",
    environment: plan.environment,
    bindings: plan.required.map(({ name, key, folder }) =>
      folder === undefined ? { key, as: name } : { key, folder, as: name },
    ),
  };
}

export function buildDevReport(
  plan: DevPlan,
  available: ReadonlyMap<string | undefined, ReadonlySet<string>>,
): DevReport {
  const missing: DevMissing[] = [];
  for (const requirement of plan.required) {
    if (available.get(requirement.folder)?.has(requirement.key)) continue;
    missing.push({
      name: requirement.name,
      source: bindingSource(requirement),
      reason: "absent",
      locations: requirement.locations,
    });
  }
  for (const name of plan.unmapped) {
    missing.push({ name, source: null, reason: "unmapped", locations: [] });
  }
  const required = plan.required.length + plan.unmapped.length;
  return {
    ok: missing.length === 0,
    projectId: plan.projectId,
    environment: plan.environment,
    profile: plan.profile,
    sources: plan.sources,
    ignored: plan.ignored,
    reserved: plan.reserved,
    required,
    present: required - missing.length,
    missing,
  };
}

export function locationText(environment: string, folder?: string): string {
  return toTerminalText(folder ? `${environment}/${folder}` : environment);
}

export function formatDevReport(report: DevReport): string {
  const lines = ["", `  ${pc.bold("relic dev")} ${pc.cyan(locationText(report.environment))}`];
  if (report.profile) lines.push(`  ${pc.dim(`Profile ${report.profile} (output names)`)}`);
  const sources = report.sources
    .map((source) => (source.type === "scan" ? `scan of ${source.path}` : source.path))
    .join(", ");
  if (sources) lines.push(`  ${pc.dim(`Required keys from ${toTerminalText(sources)}`)}`);
  if (report.ignored.length > 0) lines.push(`  ${pc.dim(`Ignoring ${report.ignored.join(", ")}`)}`);
  if (report.reserved.length > 0) {
    lines.push(`  ${pc.yellow(`Never injected (reserved): ${report.reserved.join(", ")}`)}`);
  }
  lines.push("");

  const absent = report.missing.filter((item) => item.reason === "absent");
  const unmapped = report.missing.filter((item) => item.reason === "unmapped");
  if (absent.length > 0) {
    lines.push(`  ${pc.red(pc.bold(`Missing (${absent.length})`))}`);
    const width = Math.max(...absent.map((item) => item.name.length)) + 2;
    for (const item of absent) {
      const from = item.source && item.source !== item.name ? `from ${item.source}  ` : "";
      lines.push(
        `    ${pc.red(item.name.padEnd(width))}${pc.dim(from + item.locations.join(", "))}`,
      );
    }
    lines.push("");
  }
  if (unmapped.length > 0) {
    lines.push(`  ${pc.red(pc.bold(`Not in profile ${report.profile} (${unmapped.length})`))}`);
    lines.push(...unmapped.map((item) => `    ${pc.red(item.name)}`));
    lines.push("");
  }

  const mark = report.ok ? pc.green("✓") : pc.red("✗");
  lines.push(`  ${mark} ${report.present}/${report.required} required keys present`);
  lines.push("");
  if (absent.length > 0) {
    lines.push(pc.dim("  Next: ask a project owner to add the missing keys, or if you are not a"));
    lines.push(pc.dim("  member yet, request them with `relic dev --request`."));
  }
  if (unmapped.length > 0) {
    lines.push(pc.dim(`  Next: map the names in [profiles.${report.profile}.keys] in relic.toml.`));
  }
  if (report.ok) lines.push(pc.dim("  Next: relic dev -- <command>"));
  lines.push("");
  return lines.join("\n");
}
