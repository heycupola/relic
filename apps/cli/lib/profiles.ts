import { isReservedGrantKey } from "@repo/backend/convex/lib/accessRequestSchema";
import { findConfig, type RelicConfig } from "./config";

export interface ProfileBinding {
  key: string;
  folder?: string;
  as: string;
}

export interface Profile {
  name: string;
  environment?: string;
  bindings: ProfileBinding[];
}

export type ResolvedProfile = Profile & { environment: string };

export class ProfileError extends Error {
  override name = "ProfileError";
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const FOLDER_NAME = /^[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/;
const PRINTABLE_FIELD = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL_CHARS = /\p{Cc}/u;

const MAX_NAME_LENGTH = 128;
const MAX_PROFILES = 100;
const MAX_BINDINGS = 1000;
const PROFILE_FIELDS = new Set(["environment", "keys"]);

const PROTOTYPE_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), "prototype"]);

type Table = Record<string, unknown>;

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  );
}

function fail(message: string): never {
  throw new ProfileError(message);
}

export function isProfileName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && PROFILE_NAME.test(name) && !PROTOTYPE_NAMES.has(name);
}

export function isEnvironmentName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= MAX_NAME_LENGTH &&
    name.trim() === name &&
    !CONTROL_CHARS.test(name) &&
    slugOf(name).length > 0
  );
}

/** Mirrors the backend's name-to-slug lookup for environments and folders. */
function slugOf(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function quoteField(name: string): string {
  return PRINTABLE_FIELD.test(name) ? `"${name}"` : "an unsupported field";
}

/** True when `key` may be set in a child's environment by a profile. */
export function isSafeOutputKey(key: string): boolean {
  if (typeof key !== "string" || key.length > MAX_NAME_LENGTH || !ENV_NAME.test(key)) return false;
  return !PROTOTYPE_NAMES.has(key) && !isReservedGrantKey(key);
}

/** Parses `KEY` or `folder/KEY`; anything else (wildcards, nesting, empty parts) is rejected. */
export function parseBindingPath(path: unknown): { key: string; folder?: string } | null {
  if (typeof path !== "string" || path.length > MAX_NAME_LENGTH * 2 + 1) return null;
  const parts = path.split("/");
  const key = parts[parts.length - 1]!;
  if (key.length > MAX_NAME_LENGTH || !ENV_NAME.test(key)) return null;
  if (parts.length === 1) return { key };
  if (parts.length !== 2) return null;
  const folder = parts[0]!;
  if (folder.length > MAX_NAME_LENGTH || !FOLDER_NAME.test(folder)) return null;
  return { key, folder };
}

export function bindingSource(binding: Pick<ProfileBinding, "key" | "folder">): string {
  return binding.folder ? `${binding.folder}/${binding.key}` : binding.key;
}

function parseBindings(where: string, keys: unknown): ProfileBinding[] {
  if (!isTable(keys)) {
    fail(`relic.toml: [${where}.keys] must be a table of OUTPUT = "KEY" or "folder/KEY" entries`);
  }
  const outputs = Object.keys(keys);
  if (outputs.length === 0) fail(`relic.toml: [${where}.keys] must list at least one key`);
  if (outputs.length > MAX_BINDINGS) {
    fail(`relic.toml: [${where}.keys] lists more than ${MAX_BINDINGS} keys`);
  }

  const bindings: ProfileBinding[] = [];
  const outputsByUpper = new Map<string, string>();
  const folderBySlug = new Map<string, string>();

  for (const output of outputs) {
    if (output.length > MAX_NAME_LENGTH || !ENV_NAME.test(output)) {
      fail(
        `relic.toml: [${where}.keys] has an output name that is not a valid environment variable name`,
      );
    }
    if (!isSafeOutputKey(output)) {
      fail(`relic.toml: ${where}.keys.${output} is a reserved name and cannot be set by a profile`);
    }

    const upper = output.toUpperCase();
    const existing = outputsByUpper.get(upper);
    if (existing !== undefined) {
      fail(
        `relic.toml: ${where}.keys.${existing} and ${output} conflict (names differ only by case)`,
      );
    }
    outputsByUpper.set(upper, output);

    const source = parseBindingPath(keys[output]);
    if (!source) {
      fail(
        `relic.toml: ${where}.keys.${output} must be a string of the form "KEY" or "folder/KEY"`,
      );
    }

    if (source.folder !== undefined) {
      const slug = slugOf(source.folder);
      const spelling = folderBySlug.get(slug);
      if (spelling !== undefined && spelling !== source.folder) {
        fail(
          `relic.toml: [${where}.keys] refers to the same folder as "${spelling}" and "${source.folder}"; use one spelling`,
        );
      }
      folderBySlug.set(slug, source.folder);
    }

    bindings.push(
      source.folder === undefined
        ? { key: source.key, as: output }
        : { key: source.key, folder: source.folder, as: output },
    );
  }

  return bindings;
}

function parseProfile(name: string, value: unknown): Profile {
  const where = `profiles.${name}`;
  if (!isTable(value)) fail(`relic.toml: [${where}] must be a table`);

  for (const field of Object.keys(value)) {
    if (!PROFILE_FIELDS.has(field)) {
      fail(
        `relic.toml: [${where}] has ${quoteField(field)}; only "environment" and "keys" are allowed`,
      );
    }
  }

  let environment: string | undefined;
  if (Object.hasOwn(value, "environment")) {
    const pinned = value.environment;
    if (typeof pinned !== "string" || !isEnvironmentName(pinned)) {
      fail(`relic.toml: ${where}.environment must be a non-empty environment name`);
    }
    environment = pinned;
  }

  const bindings = parseBindings(where, Object.hasOwn(value, "keys") ? value.keys : undefined);
  return environment === undefined ? { name, bindings } : { name, environment, bindings };
}

/** Validates `[profiles]` in relic.toml. Errors name the offending entry but never echo its value. */
export function parseProfiles(config: RelicConfig): Profile[] {
  if (!isTable(config) || !Object.hasOwn(config, "profiles")) return [];
  const raw = config.profiles;
  if (raw === undefined) return [];
  if (!isTable(raw)) fail("relic.toml: [profiles] must be a table");

  const names = Object.keys(raw);
  if (names.length > MAX_PROFILES) fail(`relic.toml: [profiles] defines more than ${MAX_PROFILES}`);

  const namesByLower = new Map<string, string>();
  const profiles: Profile[] = [];
  for (const name of names) {
    if (!isProfileName(name)) {
      fail("relic.toml: [profiles] has an invalid profile name; use letters, digits, '-' or '_'");
    }
    const lower = name.toLowerCase();
    const existing = namesByLower.get(lower);
    if (existing !== undefined) {
      fail(`relic.toml: profiles "${existing}" and "${name}" differ only by case`);
    }
    namesByLower.set(lower, name);
    profiles.push(parseProfile(name, raw[name]));
  }
  return profiles;
}

export function resolveProfile(
  config: RelicConfig | undefined,
  name: string,
  environment?: string,
): ResolvedProfile {
  if (!config) {
    fail("No relic.toml found. Run `relic init` and define [profiles.<name>] to use a profile.");
  }
  if (typeof name !== "string" || !isProfileName(name)) fail("Invalid profile name");

  const profile = parseProfiles(config).find((candidate) => candidate.name === name);
  if (!profile) fail(`Profile "${name}" is not defined in relic.toml`);

  if (environment !== undefined && !isEnvironmentName(environment)) {
    fail("--environment must be a non-empty environment name");
  }

  if (profile.environment !== undefined) {
    if (environment !== undefined && slugOf(environment) !== slugOf(profile.environment)) {
      fail(
        `Profile "${name}" is pinned to environment "${profile.environment}" and cannot be used with -e ${environment}`,
      );
    }
    return { ...profile, environment: profile.environment };
  }

  if (environment === undefined) {
    fail(`Profile "${name}" does not pin an environment; pass -e <name>`);
  }
  return { ...profile, environment };
}

/** Loads relic.toml from the current directory upward and resolves a profile for the current project. */
export async function readProfile(options: {
  profile: string;
  environment?: string;
  folder?: string;
  scope?: string;
  project?: string;
}): Promise<ResolvedProfile> {
  if (options.folder !== undefined) {
    fail("--profile selects a folder for each key and cannot be combined with --folder");
  }
  if (options.scope !== undefined) fail("--profile cannot be combined with --scope");

  const found = await findConfig();
  if (!found) {
    fail("No relic.toml found. Run `relic init` and define [profiles.<name>] to use a profile.");
  }

  const projectId = found.config.project_id;
  if (typeof projectId !== "string" || projectId.length === 0) {
    fail("relic.toml must set project_id to use a profile");
  }
  if (options.project && options.project !== projectId) {
    fail(
      "--project does not match project_id in relic.toml; a profile only applies to its project",
    );
  }
  const envProject = process.env.RELIC_PROJECT_ID;
  if (envProject && envProject !== projectId) {
    fail(
      "RELIC_PROJECT_ID does not match project_id in relic.toml; a profile only applies to its project",
    );
  }

  return resolveProfile(found.config, options.profile, options.environment);
}

/**
 * Reads each folder once (root as `undefined`) in first-use order and returns exactly the
 * profile's outputs. Any absent source fails the whole projection; there is no fallback.
 */
export async function projectProfile<T>(
  profile: Profile,
  fetch: (folder?: string) => Promise<ReadonlyMap<string, T>>,
): Promise<Record<string, T>> {
  const outputs = new Set<string>();
  const groups = new Map<string | undefined, ProfileBinding[]>();
  for (const binding of profile.bindings) {
    if (!isSafeOutputKey(binding.as)) {
      fail(`Profile "${profile.name}" sets a reserved or invalid output name`);
    }
    const upper = binding.as.toUpperCase();
    if (outputs.has(upper)) fail(`Profile "${profile.name}" sets ${binding.as} more than once`);
    outputs.add(upper);

    if (!parseBindingPath(bindingSource(binding))) {
      fail(`Profile "${profile.name}" has an invalid source for ${binding.as}`);
    }
    const group = groups.get(binding.folder) ?? [];
    group.push(binding);
    groups.set(binding.folder, group);
  }

  const values = new Map<string | undefined, ReadonlyMap<string, T>>();
  for (const folder of groups.keys()) {
    values.set(folder, await fetch(folder));
  }

  const missing = new Set<string>();
  const result: Record<string, T> = {};
  for (const binding of profile.bindings) {
    const folderValues = values.get(binding.folder)!;
    if (!folderValues.has(binding.key)) {
      missing.add(bindingSource(binding));
      continue;
    }
    result[binding.as] = folderValues.get(binding.key) as T;
  }

  if (missing.size > 0) {
    const where = profile.environment ? ` in ${profile.environment}` : "";
    fail(
      `Profile "${profile.name}" is missing ${missing.size === 1 ? "a source" : "sources"}${where}: ${[...missing].join(", ")}`,
    );
  }
  return result;
}
