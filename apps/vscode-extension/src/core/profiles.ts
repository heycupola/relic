import { checkSelection, InvalidTargetError, type SecretScope } from "./args";
import type { ProfileDeclaration } from "./config";

export interface TargetSettings {
  environment?: string;
  folder?: string;
  scope?: SecretScope;
  profile?: string;
}

/** Must match the CLI's comparison of a pinned environment with `-e`. */
function slugOf(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

/**
 * Reads an explicit `profile` from a task definition or launch configuration.
 * A present but unusable value is an error rather than a silent fallback to
 * the whole environment.
 */
export function readProfileSetting(raw: Record<string, unknown>): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(raw, "profile") || raw.profile === undefined) {
    return undefined;
  }
  if (typeof raw.profile !== "string") {
    throw new InvalidTargetError('Relic "profile" must be the name of a profile in relic.toml.');
  }
  return raw.profile;
}

/**
 * Applies an explicitly selected profile. A pinned environment is used when
 * none was given; a different explicit environment is a conflict. Without a
 * profile the settings are returned unchanged.
 */
export function resolveSettings(
  settings: TargetSettings,
  profiles: ReadonlyMap<string, ProfileDeclaration>,
): TargetSettings {
  checkSelection(settings);
  const { profile } = settings;
  if (profile === undefined) return settings;

  const declaration = profiles.get(profile);
  if (!declaration) {
    throw new InvalidTargetError(`Relic profile "${profile}" is not declared in relic.toml.`);
  }
  const pinned = declaration.environment;
  if (pinned && settings.environment && slugOf(settings.environment) !== slugOf(pinned)) {
    throw new InvalidTargetError(
      `Relic profile "${profile}" is pinned to the "${pinned}" environment, but "${settings.environment}" was requested.`,
    );
  }
  return { environment: settings.environment || pinned, profile };
}
