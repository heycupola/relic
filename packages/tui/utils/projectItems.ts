import type {
  Environment,
  Folder,
  Secret,
  SecretScope,
  SecretValueType,
  ViewLevel,
} from "../types/models";

export type ProjectItem =
  | { type: "env"; id: string; name: string; rotateEveryDays?: number }
  | { type: "folder"; id: string; name: string; secretCount: number }
  | {
      type: "secret";
      id: string;
      name: string;
      value: string | null;
      secretType: SecretValueType;
      secretScope: SecretScope;
      valueChangedAt?: number;
      rotateEveryDays?: number;
    };

export type SecretItem = Extract<ProjectItem, { type: "secret" }>;

export interface ProjectLocation {
  viewLevel: ViewLevel;
  environmentId: string | null;
  folderId: string | null;
}

export function secretsInView(secrets: Secret[], location: ProjectLocation): Secret[] {
  if (location.viewLevel === "folder" && location.folderId) {
    return secrets.filter((s) => s.folderId === location.folderId);
  }
  if (location.viewLevel === "environment" && location.environmentId) {
    return secrets.filter((s) => s.environmentId === location.environmentId && !s.folderId);
  }
  return [];
}

function toSecretItem(secret: Secret, values: ReadonlyMap<string, string> | null): ProjectItem {
  return {
    type: "secret",
    id: secret.id,
    name: secret.key,
    value: values?.get(secret.id) ?? null,
    secretType: secret.type || "string",
    secretScope: secret.scope || "shared",
    valueChangedAt: secret.valueChangedAt,
    rotateEveryDays: secret.rotateEveryDays,
  };
}

export function buildProjectItems(
  location: ProjectLocation,
  environments: Environment[],
  folders: Folder[],
  secrets: Secret[],
  values: ReadonlyMap<string, string> | null = null,
): ProjectItem[] {
  if (location.viewLevel === "environments") {
    return environments.map((e) => ({
      type: "env",
      id: e.id,
      name: e.name,
      rotateEveryDays: e.rotateEveryDays,
    }));
  }
  const folderItems: ProjectItem[] =
    location.viewLevel === "environment"
      ? folders
          .filter((f) => f.environmentId === location.environmentId)
          .map((f) => ({
            type: "folder",
            id: f.id,
            name: f.name,
            secretCount: secrets.filter((s) => s.folderId === f.id).length,
          }))
      : [];
  return [...folderItems, ...secretsInView(secrets, location).map((s) => toSecretItem(s, values))];
}

/** "1 secret", "4 secrets". */
export function countOf(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`;
}

/** What a list of folders and secrets holds, for the line over it. */
export function describeItems(items: readonly ProjectItem[], viewLevel: ViewLevel): string {
  const secrets = countOf(items.filter((item) => item.type === "secret").length, "secret");
  if (viewLevel === "folder") return secrets;
  const folders = items.filter((item) => item.type === "folder").length;
  return `${countOf(folders, "folder")} · ${secrets}`;
}
