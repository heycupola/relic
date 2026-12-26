import * as p from "@clack/prompts";
import {
  getApi,
  type Environment,
  type Folder,
  type Organization,
  type OrganizationAccess,
  type ProjectListItem,
  type ProtectedApi,
} from "./api";
import {
  hasActiveSession,
  isAuthError,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
  PROJECT_ID_REQUIRED_MESSAGE,
  resolveProjectIdWithConfig,
} from "./cli";
import { type Failure, toJsonFailure } from "./failure";
import { type JsonErrorCode, type JsonErrorDetails, printJsonError } from "./json";
import ora, { type Ora } from "./spinner";
import { exitWithTelemetry } from "./telemetry";
import * as ui from "./ui";

export type ResourceApi = Pick<
  ProtectedApi,
  | "getFullUser"
  | "listProjects"
  | "listSharedProjects"
  | "createProject"
  | "updateProject"
  | "archiveProject"
  | "unarchiveProject"
  | "listOrganizations"
  | "moveProjectToOrganization"
  | "getProjectEnvironments"
  | "getEnvironmentData"
  | "createEnvironment"
  | "updateEnvironment"
  | "deleteEnvironment"
  | "createFolder"
  | "updateFolder"
  | "deleteFolder"
>;

export interface ResourceCommandDeps {
  api: () => ResourceApi;
  hasActiveSession: () => Promise<boolean>;
  resolveProjectId: (project?: string) => Promise<string | null>;
  confirm: (message: string) => Promise<boolean>;
  isInteractive: () => boolean;
  env: Record<string, string | undefined>;
  exit: (code: number) => Promise<never>;
}

async function confirmWithPrompt(message: string): Promise<boolean> {
  const confirmed = await p.confirm({ message, initialValue: false });
  return !p.isCancel(confirmed) && confirmed === true;
}

export const defaultResourceDeps: ResourceCommandDeps = {
  api: getApi,
  hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  confirm: confirmWithPrompt,
  isInteractive: () => !!process.stdin.isTTY,
  env: process.env,
  exit: exitWithTelemetry,
};

export class ResourceCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
    readonly details: JsonErrorDetails = {},
  ) {
    super(message);
    this.name = "ResourceCommandError";
  }
}

/** Management commands act as the signed-in user, never as a CI token. */
export async function requireUserSession(deps: ResourceCommandDeps): Promise<void> {
  if (deps.env.RELIC_SERVICE_TOKEN || deps.env.RELIC_API_KEY) {
    throw new ResourceCommandError(
      "Managing projects, environments, and folders requires a user session. Unset RELIC_API_KEY and RELIC_SERVICE_TOKEN, then run `relic login`.",
      "invalid_option",
    );
  }
  if (!(await deps.hasActiveSession())) {
    throw new ResourceCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

export async function requireProjectId(
  deps: ResourceCommandDeps,
  project?: string,
): Promise<string> {
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new ResourceCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

export function requireName(name: string, label: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new ResourceCommandError(`${label} name is required.`, "invalid_option");
  return trimmed;
}

function projectMatches(project: ProjectListItem, reference: string): boolean {
  const needle = reference.toLowerCase();
  return (
    project.id === reference ||
    project.name.toLowerCase() === needle ||
    project.slug.toLowerCase() === needle
  );
}

const ORGANIZATION_ACCESS: readonly OrganizationAccess[] = ["none", "viewer", "editor"];

export function parseOrganizationAccess(value: string): OrganizationAccess {
  const access = ORGANIZATION_ACCESS.find((item) => item === value.trim().toLowerCase());
  if (!access) {
    throw new ResourceCommandError(
      `Invalid access "${value}". Use one of: ${ORGANIZATION_ACCESS.join(", ")}.`,
      "invalid_option",
    );
  }
  return access;
}

/** Finds an organization by ID, slug, or name. Without a reference, the user's only one is used. */
export async function resolveOrganization(
  api: Pick<ResourceApi, "listOrganizations">,
  reference?: string,
): Promise<Organization> {
  const organizations = await api.listOrganizations();
  if (organizations.length === 0) {
    throw new ResourceCommandError("You're not a member of any organization.", "invalid_option");
  }
  const available = organizations.map((item) => `${item.name} (${item.slug})`).join(", ");
  const ref = reference?.trim();
  if (!ref) {
    if (organizations.length === 1) return organizations[0]!;
    throw new ResourceCommandError(
      `You're in more than one organization. Pass --org with one of: ${available}.`,
      "invalid_option",
    );
  }
  const exact = organizations.find((item) => item.id === ref || item.slug === ref.toLowerCase());
  const matches = exact
    ? [exact]
    : organizations.filter((item) => item.name.toLowerCase() === ref.toLowerCase());
  if (matches.length === 1) return matches[0]!;
  throw new ResourceCommandError(
    matches.length > 1
      ? `Multiple organizations are named "${ref}". Use a slug: ${available}.`
      : `Organization "${ref}" not found. Available: ${available}.`,
    "invalid_option",
  );
}

/** Resolves a project the user may manage by ID, name, or slug. */
export async function resolveManagedProject(
  api: ResourceApi,
  reference: string,
): Promise<ProjectListItem> {
  const ref = reference.trim();
  if (!ref) throw new ResourceCommandError("Project name or ID is required.", "invalid_option");

  const [owned, shared] = await Promise.all([
    api.listProjects(),
    api.listSharedProjects().catch(() => []),
  ]);
  const managed = [...owned, ...shared.filter((project) => project.canManage)];
  const byId = managed.find((project) => project.id === ref);
  if (byId) return byId;

  const matches = managed.filter((project) => projectMatches(project, ref));
  if (matches.length > 1) {
    const choices = matches.map((project) => `${project.name} (${project.id})`).join(", ");
    throw new ResourceCommandError(
      `Multiple projects match "${ref}": ${choices}. Use a project ID.`,
      "invalid_option",
    );
  }
  if (matches.length === 1) return matches[0]!;

  if (shared.some((project) => projectMatches(project, ref))) {
    throw new ResourceCommandError(
      `Project "${ref}" is shared with you. Only the project owner or an organization admin can change it.`,
      "permission_denied",
    );
  }

  throw new ResourceCommandError(`Project "${ref}" not found.`, "project_not_found");
}

export function findEnvironment(
  environments: Environment[],
  reference: string,
): Environment | undefined {
  const ref = reference.trim();
  if (!ref) return undefined;
  const needle = ref.toLowerCase();
  return (
    environments.find((environment) => environment.id === ref) ??
    environments.find(
      (environment) =>
        environment.name.toLowerCase() === needle || environment.slug?.toLowerCase() === needle,
    )
  );
}

export async function resolveEnvironment(
  api: ResourceApi,
  projectId: string,
  reference: string,
): Promise<Environment> {
  const ref = reference.trim();
  if (!ref) throw new ResourceCommandError("Environment name is required.", "invalid_option");
  const environments = await api.getProjectEnvironments(projectId);
  const environment = findEnvironment(environments, ref);
  if (!environment) {
    const available = environments.map((item) => item.name).join(", ");
    throw new ResourceCommandError(
      `Environment "${ref}" not found. Available: ${available || "none"}`,
      "environment_not_found",
    );
  }
  return environment;
}

export function findFolder(folders: Folder[], reference: string): Folder | undefined {
  const ref = reference.trim();
  if (!ref) return undefined;
  const needle = ref.toLowerCase();
  return (
    folders.find((folder) => folder.id === ref) ??
    folders.find((folder) => folder.name.toLowerCase() === needle)
  );
}

export async function resolveFolder(
  api: ResourceApi,
  environment: Pick<Environment, "id" | "name">,
  reference: string,
): Promise<Folder> {
  const ref = reference.trim();
  if (!ref) throw new ResourceCommandError("Folder name is required.", "invalid_option");
  const data = await api.getEnvironmentData(environment.id);
  const folder = findFolder(data.folders, ref);
  if (!folder) {
    const available = data.folders.map((item) => item.name).join(", ");
    throw new ResourceCommandError(
      `Folder "${ref}" not found in environment "${environment.name}". Available: ${available || "none"}`,
      "folder_not_found",
    );
  }
  return folder;
}

/** Returns false when the user declines; throws when confirmation cannot be shown. */
export async function confirmAction(
  message: string,
  options: { yes?: boolean; json?: boolean },
  deps: Pick<ResourceCommandDeps, "confirm" | "isInteractive">,
): Promise<boolean> {
  if (options.yes) return true;
  if (options.json) {
    throw new ResourceCommandError(
      "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).",
      "invalid_option",
    );
  }
  if (!deps.isInteractive()) {
    throw new ResourceCommandError(
      "Confirmation required. Re-run with --yes in non-interactive shells.",
      "invalid_option",
    );
  }
  return await deps.confirm(message);
}

export function toResourceError(err: unknown): Failure {
  if (err instanceof ResourceCommandError) {
    return { code: err.code, message: err.message, ...err.details };
  }
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  const parsed = parseConvexError(err);
  const codeByConvex: Record<string, JsonErrorCode> = {
    PROJECT_NOT_FOUND: "project_not_found",
    ENVIRONMENT_NOT_FOUND: "environment_not_found",
    FOLDER_NOT_FOUND: "folder_not_found",
    INVALID_ARGUMENTS: "invalid_option",
  };
  return { code: codeByConvex[parsed.code ?? ""] ?? "failed", message: parsed.message };
}

export async function reportResourceError(
  err: unknown,
  json: boolean,
  spinner: Ora | null,
  deps: Pick<ResourceCommandDeps, "exit">,
): Promise<never> {
  const failure = toResourceError(err);
  const { message } = failure;
  if (json) {
    spinner?.stop();
    printJsonError(toJsonFailure(err, failure));
  } else if (spinner) {
    spinner.fail(message);
  } else {
    ui.err.fail(message);
  }
  return deps.exit(1);
}

export function createSpinner(json: boolean, text: string): Ora {
  return ora({ text, isSilent: json }).start();
}
