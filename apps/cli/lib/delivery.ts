import type {
  AuthMode,
  PrepareSecretsResult,
  RunOptions,
  SecretFetchOptions,
} from "../commands/run";
import { resolveProjectIdWithConfig } from "./cli";
import { isSafeOutputKey, projectProfile, readProfile, type ResolvedProfile } from "./profiles";
import { assessVaultItem } from "./vault-health";
import { isDevelopmentEnvironment } from "./vault-model";
import type { VaultRecord } from "./vault-store";

export type LaunchFlags = Omit<RunOptions, "profile" | "environment"> & {
  environment?: string;
  profile?: string;
  force?: boolean;
};

/** Resolve configuration once before any credential reads. Never interpret a missing pin as dev. */
export async function resolveLaunchFlags(
  flags: LaunchFlags,
): Promise<RunOptions & { force?: boolean }> {
  const { profile, environment, ...options } = flags;
  if (profile === undefined) return { ...options, environment: environment ?? "" };
  const project = (await resolveProjectIdWithConfig(options.project)) ?? undefined;
  const resolved = await readProfile({ ...options, project, profile, environment });
  return {
    ...options,
    project: process.env.RELIC_SERVICE_TOKEN ? options.project : project,
    environment: resolved.environment,
    profile: resolved,
  };
}

export type SourceLoader = (
  source: RunOptions,
  selection?: Pick<SecretFetchOptions, "keys" | "allowEmpty">,
) => Promise<PrepareSecretsResult>;

/** Shared by local execution and audited platform pushes. Select before decrypting, then alias. */
export async function loadProfileSecrets(
  profile: ResolvedProfile,
  load: SourceLoader,
  project?: string,
  grant?: string,
): Promise<PrepareSecretsResult> {
  const keysByFolder = new Map<string | undefined, Set<string>>();
  for (const { folder, key } of profile.bindings) {
    const keys = keysByFolder.get(folder) ?? new Set<string>();
    keys.add(key);
    keysByFolder.set(folder, keys);
  }
  const secrets = await projectProfile(profile, async (folder) => {
    const result = await load(
      {
        environment: profile.environment,
        folder,
        project,
        ...(grant === undefined ? {} : { grant }),
      },
      { keys: keysByFolder.get(folder), allowEmpty: true },
    );
    return new Map(Object.entries(result.secrets));
  });
  return { secrets, count: Object.keys(secrets).length };
}

interface PersonalTarget {
  projectId: string;
  environmentId: string;
  environment: string;
  profile?: string;
  folder?: string;
}

/** A private binding is deliberately outside the repository's control. Reject drift, not just duplicates. */
export function mergePersonal(
  base: Record<string, string>,
  items: VaultRecord[],
  target: PersonalTarget,
): PrepareSecretsResult {
  if (!isDevelopmentEnvironment(target.environment)) {
    throw new Error("Personal links require a dev, development or local environment.");
  }
  const result = { ...base };
  const targets = new Set<string>();
  const existing = new Set(Object.keys(base).map((key) => key.toUpperCase()));
  const now = Date.now();
  for (const item of items) {
    let checked = false;
    for (const link of item.links) {
      if (
        link.projectId !== target.projectId ||
        link.environment.toLowerCase() !== target.environment.toLowerCase() ||
        link.profile !== target.profile ||
        link.folder?.toLowerCase() !== target.folder?.toLowerCase()
      )
        continue;

      if (link.environmentId !== target.environmentId) {
        throw new Error("A personal link points to a replaced environment. Relink the item.");
      }
      if (!checked && assessVaultItem(item, now, 0).status === "overdue") {
        throw new Error("A linked credential has expired. Review `relic vault health`.");
      }
      checked = true;
      const key = link.as.toUpperCase();
      if (!isSafeOutputKey(link.as) || targets.has(key)) {
        throw new Error("Invalid or conflicting personal links. Check `relic vault links`.");
      }
      const value = item.fields[link.field];
      if (!Object.hasOwn(item.fields, link.field) || typeof value !== "string") {
        throw new Error("A linked field is unavailable. Relink the item.");
      }
      if (link.override ? !Object.hasOwn(base, link.as) : existing.has(key)) {
        throw new Error(`The destination for ${link.as} changed. Review and relink the item.`);
      }
      result[link.as] = value;
      targets.add(key);
    }
  }
  if (targets.size === 0) {
    throw new Error("No personal links for this selection. Check `relic vault links`.");
  }
  return { secrets: result, count: Object.keys(result).length };
}

export async function deliverSecrets(
  options: RunOptions,
  mode: AuthMode,
  ci: boolean,
  load: SourceLoader,
): Promise<PrepareSecretsResult> {
  const { profile, personal, ...source } = options;
  if (personal) {
    if (mode !== "session" || ci || !isDevelopmentEnvironment(source.environment)) {
      throw new Error(
        "--personal requires a local login and a dev, development or local environment.",
      );
    }
    if (source.scope !== undefined) throw new Error("--personal cannot be combined with --scope.");
    if (source.folder !== undefined && !source.folder.trim()) throw new Error("Empty folder name.");
    const project = await resolveProjectIdWithConfig(source.project);
    if (!project) throw new Error("A project is required for personal links.");
    source.project = project;
  }
  const result = profile
    ? await loadProfileSecrets(profile, load, source.project, source.grant)
    : await load(source, personal ? { allowEmpty: true } : undefined);
  if (!personal) return result;

  const { getApi } = await import("./api");
  const projectId = source.project!;
  const environments = await getApi().getProjectEnvironments(projectId);
  const environment = environments.find(
    (e) => e.projectId === projectId && e.name.toLowerCase() === source.environment.toLowerCase(),
  );
  if (!environment) throw new Error("Personal link environment not found.");
  const { listVaultItems } = await import("./vault-store");
  return mergePersonal(result.secrets, await listVaultItems(), {
    projectId,
    environmentId: environment.id,
    environment: environment.name,
    folder: source.folder,
    profile: profile?.name,
  });
}
