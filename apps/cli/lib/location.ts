import type { ProtectedApi } from "./api";

export type LocationApi = Pick<ProtectedApi, "getProjectEnvironments" | "getEnvironmentData">;

export interface LocationReference {
  environment: string;
  folder?: string;
}

// A document ID is one run of lowercase letters and digits. No name is expected to look like that.
const ID_SHAPE = /^[a-z0-9]{20,64}$/;

export function looksLikeId(reference: string): boolean {
  return ID_SHAPE.test(reference);
}

/** Mirrors the backend's name-to-slug lookup for environments and folders. */
export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

/** By ID first, then by the name match the command already had. */
export function findByIdOrName<T extends { id: string }>(
  items: readonly T[],
  reference: string,
  matchesName: (item: T) => boolean,
): T | undefined {
  return items.find((item) => item.id === reference) ?? items.find(matchesName);
}

/**
 * For a command whose server call takes names: an environment or folder ID becomes its name.
 * A reference that doesn't look like an ID costs no request. One that matches nothing comes
 * back as it was typed, so the server call reports it as it did before.
 */
export async function resolveLocationNames(
  api: LocationApi,
  projectId: string,
  location: LocationReference,
): Promise<LocationReference> {
  const folderIsId = location.folder !== undefined && looksLikeId(location.folder);
  if (!looksLikeId(location.environment) && !folderIsId) return location;

  const environments = await api.getProjectEnvironments(projectId);
  // The server call finds an environment by the slug of what was typed, so "my-env" is "My Env".
  const slug = slugOf(location.environment);
  const environment = findByIdOrName(
    environments,
    location.environment,
    (candidate) => slugOf(candidate.name) === slug,
  );
  if (!environment) return location;
  if (!folderIsId) return { ...location, environment: environment.name };

  const { folders } = await api.getEnvironmentData(environment.id);
  const folder = folders.find((candidate) => candidate.id === location.folder);
  return { environment: environment.name, folder: folder?.name ?? location.folder };
}
