import type { Command } from "commander";
import pc from "picocolors";
import { stringify } from "smol-toml";
import { collectRequiredKeys, readCheckIgnore, type RequiredKeySource } from "../lib/check";
import { findConfig } from "../lib/config";
import { compileIgnore, type RequiredKeys } from "../lib/env-keys";
import { getErrorMessage } from "../lib/cli";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import {
  bindingSource,
  isEnvironmentName,
  isProfileName,
  isSafeOutputKey,
  parseBindingPath,
  parseProfiles,
  type Profile,
} from "../lib/profiles";
import {
  RECEIPTS_NOTE,
  ReceiptError,
  readDeliveries,
  type RecordedDelivery,
} from "../lib/push/receipts";
import { exitWithTelemetry } from "../lib/telemetry";

const DECLARED_NOTE =
  "Declared in relic.toml only; this is not evidence of a deployment or runtime use.";

const WHERE_HELP = `
Without --deployments, where only reads relic.toml: no login, no network.

--deployments also shows local writes and removals from \`relic push --record-receipt\`.
It verifies your login outside CI and uses project_id in relic.toml or RELIC_PROJECT_ID.
This history does not show the current state of a platform.

  relic where database/URL --deployments --json`;

export interface ProfileListJson {
  profiles: Array<{
    name: string;
    environment: string | null;
    keys: Array<{ as: string; source: string; folder: string | null; key: string }>;
  }>;
}

export interface DeclaredUsage {
  profile: string;
  environment: string | null;
  as: string;
  source: string;
  matches: Array<"output" | "source">;
}

export interface WhereJson {
  key: string;
  declared: boolean;
  usages: DeclaredUsage[];
  note: string;
  deployments?: {
    recorded: boolean;
    projectId: string;
    deliveries: RecordedDelivery[];
    note: string;
  };
}

export interface WhereDeps {
  /** Must require a login session; the result scopes which receipts can be read. */
  currentUserId(): Promise<string>;
  receiptsDir(): Promise<string>;
}

const defaultWhereDeps: WhereDeps = {
  async currentUserId() {
    if (
      process.env.RELIC_SERVICE_TOKEN ||
      process.env.RELIC_API_KEY ||
      (await import("./run")).isCiEnvironment()
    ) {
      throw new CommandError(
        "invalid_option",
        "--deployments requires a login session outside CI, without RELIC_API_KEY or RELIC_SERVICE_TOKEN.",
      );
    }
    const { validateSession } = await import("@repo/auth");
    const session = await validateSession();
    if (!session.isValid || session.isExpired) {
      throw new CommandError("not_logged_in", "Run `relic login` to read deployment receipts.");
    }
    try {
      const { getApi } = await import("../lib/api");
      return (await getApi().getCurrentUser()).id;
    } catch {
      throw new CommandError(
        "not_logged_in",
        "Could not verify your login for deployment receipts.",
      );
    }
  },
  async receiptsDir() {
    return (await import("@repo/auth")).getConfigDir();
  },
};

export interface ProfileSuggestion {
  profile: string;
  environment: string | null;
  exists: boolean;
  sources: RequiredKeySource[];
  keys: Array<{ name: string; locations: string[] }>;
  declared: string[];
  skipped: Array<{ name: string; reason: "reserved" }>;
  toml: string;
}

class CommandError extends Error {
  constructor(
    readonly code: JsonErrorCode,
    message: string,
  ) {
    super(message);
  }
}

async function loadProfiles(): Promise<Profile[]> {
  const found = await findConfig();
  if (!found) throw new CommandError("no_config", "No relic.toml found. Run `relic init` first.");
  return parseProfiles(found.config);
}

async function fail(json: boolean | undefined, err: unknown): Promise<never> {
  const code = err instanceof CommandError ? err.code : "failed";
  const message = getErrorMessage(err);
  if (json) printJsonError(code, message);
  else console.error(pc.red(`Error: ${message}`));
  return exitWithTelemetry(1);
}

export function toProfileListJson(profiles: Profile[]): ProfileListJson {
  return {
    profiles: profiles.map((profile) => ({
      name: profile.name,
      environment: profile.environment ?? null,
      keys: profile.bindings.map((binding) => ({
        as: binding.as,
        source: bindingSource(binding),
        folder: binding.folder ?? null,
        key: binding.key,
      })),
    })),
  };
}

export function formatProfileList(profiles: Profile[]): string {
  if (profiles.length === 0) {
    return `\n  ${pc.dim("No profiles in relic.toml. Run `relic profile suggest` to draft one.")}\n`;
  }
  const lines = [""];
  for (const profile of profiles) {
    const env = profile.environment ? pc.cyan(profile.environment) : pc.dim("requires -e");
    lines.push(`  ${pc.bold(profile.name)} ${pc.dim("·")} ${env}`);
    const width = Math.max(...profile.bindings.map((b) => b.as.length)) + 2;
    for (const binding of profile.bindings) {
      lines.push(`    ${binding.as.padEnd(width)}${pc.dim(`← ${bindingSource(binding)}`)}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function sameFolder(a: string | undefined, b: string | undefined): boolean {
  return (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
}

/** Matches an output name, a source key in any folder, or an exact `folder/KEY` source. */
export function findDeclaredUsages(profiles: Profile[], query: string): DeclaredUsage[] {
  const path = parseBindingPath(query);
  if (!path) throw new CommandError("invalid_option", "Key must be KEY or folder/KEY");

  const usages: DeclaredUsage[] = [];
  for (const profile of profiles) {
    for (const binding of profile.bindings) {
      const matches: DeclaredUsage["matches"] = [];
      if (path.folder === undefined) {
        if (binding.as === path.key) matches.push("output");
        if (binding.key === path.key) matches.push("source");
      } else if (binding.key === path.key && sameFolder(binding.folder, path.folder)) {
        matches.push("source");
      }
      if (matches.length === 0) continue;
      usages.push({
        profile: profile.name,
        environment: profile.environment ?? null,
        as: binding.as,
        source: bindingSource(binding),
        matches,
      });
    }
  }
  return usages;
}

export function formatWhere(query: string, usages: DeclaredUsage[]): string {
  if (usages.length === 0) {
    return `\n  ${pc.yellow(`${query} is not declared by any profile in relic.toml`)}\n`;
  }
  const lines = ["", `  ${pc.bold(query)}`];
  for (const usage of usages) {
    const env = usage.environment ?? "requires -e";
    lines.push(
      `    ${pc.cyan(usage.profile)} ${pc.dim(`(${env})`)}  ${usage.as} ${pc.dim(`← ${usage.source}`)}`,
    );
  }
  lines.push("", `  ${pc.dim(DECLARED_NOTE)}`, "");
  return lines.join("\n");
}

export function formatDeliveries(query: string, deliveries: RecordedDelivery[]): string {
  const lines = ["", `  ${pc.bold("Recorded pushes")} ${pc.dim("(local receipts)")}`];
  if (deliveries.length === 0) {
    lines.push(`    ${pc.dim(`No recorded pushes match ${query}.`)}`);
  }
  for (const delivery of deliveries) {
    const status = delivery.status === "remove" ? pc.red("removed") : pc.green("written");
    const source = delivery.source ? ` ${pc.dim(`← ${delivery.source}`)}` : "";
    const profile = delivery.profile ? ` ${pc.dim(`profile ${delivery.profile}`)}` : "";
    lines.push(
      `    ${pc.dim(delivery.recordedAt)}  ${status} ${delivery.output}${source}  ${pc.cyan(delivery.target)} ${delivery.destination} ${pc.dim(`(${delivery.environment})`)}${profile}`,
    );
  }
  lines.push("", `  ${pc.dim(RECEIPTS_NOTE)}`, "");
  return lines.join("\n");
}

function formatLocation(location: { file: string; line?: number }): string {
  return location.line ? `${location.file}:${location.line}` : location.file;
}

export function buildProfileSuggestion(input: {
  name: string;
  environment?: string;
  required: RequiredKeys;
  sources: RequiredKeySource[];
  profiles: Profile[];
  isIgnored?: (key: string) => boolean;
}): ProfileSuggestion {
  if (!isProfileName(input.name)) {
    throw new CommandError("invalid_option", "Profile name must use letters, digits, '-' or '_'");
  }
  if (input.environment !== undefined && !isEnvironmentName(input.environment)) {
    throw new CommandError("invalid_option", "--environment must be a non-empty environment name");
  }
  const existing = input.profiles.find((profile) => profile.name === input.name);
  const declared = new Set(existing?.bindings.map((b) => b.as.toUpperCase()) ?? []);

  const keys: ProfileSuggestion["keys"] = [];
  const alreadyDeclared: string[] = [];
  const skipped: ProfileSuggestion["skipped"] = [];
  for (const name of [...input.required.keys()].sort()) {
    if (input.isIgnored?.(name)) continue;
    if (!isSafeOutputKey(name)) {
      skipped.push({ name, reason: "reserved" });
      continue;
    }
    if (declared.has(name.toUpperCase())) {
      alreadyDeclared.push(name);
      continue;
    }
    keys.push({
      name,
      locations: [...new Set(input.required.get(name)!.map(formatLocation))],
    });
  }

  const entries = Object.fromEntries(keys.map(({ name }) => [name, name]));
  let toml = "";
  if (keys.length > 0) {
    toml = existing
      ? stringify(entries)
      : stringify({
          profiles: {
            [input.name]: {
              ...(input.environment ? { environment: input.environment } : {}),
              keys: entries,
            },
          },
        });
  }

  return {
    profile: input.name,
    environment: existing ? (existing.environment ?? null) : (input.environment ?? null),
    exists: !!existing,
    sources: input.sources,
    keys,
    declared: alreadyDeclared,
    skipped,
    toml,
  };
}

export function formatProfileSuggestion(suggestion: ProfileSuggestion): string {
  const lines = ["", `  ${pc.bold("relic profile suggest")} ${pc.cyan(suggestion.profile)}`];
  if (suggestion.sources.length > 0) {
    const from = suggestion.sources
      .map((source) => (source.type === "scan" ? `scan of ${source.path}` : source.path))
      .join(", ");
    lines.push(`  ${pc.dim(`Required keys from ${from}`)}`);
  }
  lines.push("");

  if (suggestion.keys.length === 0) {
    lines.push(`  ${pc.green("Nothing to add.")}`);
  } else {
    lines.push(
      `  ${
        suggestion.exists
          ? `Add to [profiles.${suggestion.profile}.keys] in relic.toml:`
          : "Add to relic.toml:"
      }`,
      "",
      ...suggestion.toml
        .trimEnd()
        .split("\n")
        .map((line) => (line ? `    ${line}` : "")),
      "",
      `  ${pc.dim('Sources default to the root. Change a value to "folder/KEY" to read from a folder.')}`,
    );
  }
  if (suggestion.declared.length > 0) {
    lines.push(`  ${pc.dim(`Already declared: ${suggestion.declared.join(", ")}`)}`);
  }
  if (suggestion.skipped.length > 0) {
    lines.push(
      `  ${pc.yellow(`Skipped reserved names: ${suggestion.skipped.map((s) => s.name).join(", ")}`)}`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

interface JsonOption {
  json?: boolean;
}

interface SuggestOptions extends JsonOption {
  environment?: string;
  from?: string[];
  scan?: boolean | string[];
}

async function profileList(options: JsonOption): Promise<void> {
  try {
    const profiles = await loadProfiles();
    if (options.json) printJson(toProfileListJson(profiles));
    else console.log(formatProfileList(profiles));
  } catch (err) {
    await fail(options.json, err);
  }
}

async function profileSuggest(name: string, options: SuggestOptions): Promise<void> {
  try {
    const found = await findConfig();
    const profiles = found ? parseProfiles(found.config) : [];
    const scan =
      options.scan === true ? [] : options.scan || (options.from ? undefined : ([] as string[]));
    const collected = await collectRequiredKeys({
      rootDir: found?.rootDir ?? process.cwd(),
      from: options.from,
      scan,
    });
    const suggestion = buildProfileSuggestion({
      name,
      environment: options.environment,
      required: collected.keys,
      sources: collected.sources,
      profiles,
      isIgnored: compileIgnore(readCheckIgnore(found?.config)),
    });
    if (options.json) printJson(suggestion);
    else console.log(formatProfileSuggestion(suggestion));
  } catch (err) {
    await fail(options.json, err);
  }
}

interface WhereOptions extends JsonOption {
  deployments?: boolean;
}

/** Project scope for receipts; a profile is not needed. */
async function loadWhereScope(): Promise<{ profiles: Profile[]; projectId: string }> {
  const found = await findConfig();
  const profiles = found ? parseProfiles(found.config) : [];
  const configured = found?.config.project_id;
  const override = process.env.RELIC_PROJECT_ID;
  if (override && configured && override !== configured) {
    throw new CommandError(
      "invalid_option",
      "RELIC_PROJECT_ID does not match project_id in relic.toml.",
    );
  }
  const projectId = configured || override;
  if (typeof projectId !== "string" || !projectId) {
    throw new CommandError(
      "no_config",
      "No Relic project found. Run `relic init` or set RELIC_PROJECT_ID.",
    );
  }
  return { profiles, projectId };
}

async function where(key: string, options: WhereOptions, deps: WhereDeps): Promise<void> {
  let usages: DeclaredUsage[];
  let deployments: WhereJson["deployments"];
  try {
    if (!options.deployments) {
      usages = findDeclaredUsages(await loadProfiles(), key);
    } else {
      const path = parseBindingPath(key);
      if (!path) throw new CommandError("invalid_option", "Key must be KEY or folder/KEY");
      const { profiles, projectId } = await loadWhereScope();
      usages = findDeclaredUsages(profiles, key);
      const userId = await deps.currentUserId();
      const deliveries = readDeliveries(await deps.receiptsDir(), { userId, projectId }, path);
      deployments = {
        recorded: deliveries.length > 0,
        projectId,
        deliveries,
        note: RECEIPTS_NOTE,
      };
    }
  } catch (err) {
    if (err instanceof ReceiptError) {
      return fail(options.json, new Error(`Deployment receipts: ${err.message}`));
    }
    return fail(options.json, err);
  }

  if (options.json) {
    printJson({
      key,
      declared: usages.length > 0,
      usages,
      note: DECLARED_NOTE,
      ...(deployments ? { deployments } : {}),
    } satisfies WhereJson);
  } else {
    console.log(formatWhere(key, usages));
    if (deployments) console.log(formatDeliveries(key, deployments.deliveries));
  }
  if (usages.length === 0 && !deployments?.recorded) await exitWithTelemetry(1);
}

export function registerProfileCommands(program: Command, whereDeps = defaultWhereDeps): void {
  const profile = program
    .command("profile")
    .description("Inspect key profiles declared in relic.toml (names only, no login needed)");

  profile
    .command("list")
    .description("List profiles and the keys each one projects")
    .option("--json", "Print the result as JSON")
    .action(profileList);

  profile
    .command("suggest")
    .description("Draft a profile from .env templates and env reads in source files")
    .argument("[name]", "Profile name for the draft", "app")
    .option("-e, --environment <name>", "Pin the drafted profile to an environment")
    .option("--from <files...>", "Read required keys from these files instead of .env templates")
    .option("--scan [paths...]", "Scan these paths for env reads (default: project root)")
    .option("--json", "Print the result as JSON")
    .action(profileSuggest);

  program
    .command("where")
    .description("Show which profiles declare a key (names only, never values)")
    .argument("<key>", "Output name, source KEY, or folder/KEY")
    .option(
      "--deployments",
      "Also list pushes recorded locally by `relic push --record-receipt` (needs login)",
    )
    .option("--json", "Print the result as JSON")
    .addHelpText("after", WHERE_HELP)
    .action((key: string, options: WhereOptions) => where(key, options, whereDeps));
}
