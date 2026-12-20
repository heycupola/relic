import { parse } from "smol-toml";

export const CONFIG_FILE = "relic.toml";

export interface ProfileDeclaration {
  environment?: string;
}

export interface RelicConfig {
  projectId: string;
  profiles: ReadonlyMap<string, ProfileDeclaration>;
}

function isTable(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  );
}

/**
 * Only profile names and pinned environments are read. Key mappings are left
 * to the CLI, which resolves and validates the projection.
 */
function parseProfiles(value: unknown): Map<string, ProfileDeclaration> {
  const profiles = new Map<string, ProfileDeclaration>();
  if (!isTable(value)) return profiles;
  for (const [name, declaration] of Object.entries(value)) {
    if (!isTable(declaration)) continue;
    const environment = declaration.environment;
    profiles.set(name, typeof environment === "string" && environment ? { environment } : {});
  }
  return profiles;
}

export function parseConfig(content: string): RelicConfig | null {
  try {
    const data = parse(content);
    const projectId = data.project_id;
    if (typeof projectId !== "string" || !projectId.trim()) return null;
    return { projectId: projectId.trim(), profiles: parseProfiles(data.profiles) };
  } catch {
    return null;
  }
}

export function parseProjectId(content: string): string | null {
  return parseConfig(content)?.projectId ?? null;
}
