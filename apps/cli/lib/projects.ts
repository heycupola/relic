import type { Environment, Folder, OrganizationAccess, ProjectListItem, ProtectedApi } from "./api";
import { parseConvexError } from "./cli";
import { sharedFailure } from "./failure";

export type EnvironmentWithFolders = Environment & { folders: Folder[] };

export type ProjectSummary = ProjectListItem & { isShared: boolean };

export interface ProjectWithDetails extends ProjectSummary {
  environments: EnvironmentWithFolders[];
  /** Null for a project without an organization, and when it could not be loaded. */
  organizationAccess?: OrganizationAccess | null;
  /** The first error, when something of this project could not be loaded. */
  loadError?: string;
}

export type ProjectTreeApi = Pick<
  ProtectedApi,
  | "listProjects"
  | "listSharedProjects"
  | "getProject"
  | "getProjectEnvironments"
  | "getEnvironmentData"
>;

export async function listAllProjects(
  api: Pick<ProtectedApi, "listProjects" | "listSharedProjects">,
): Promise<ProjectSummary[]> {
  const [owned, shared] = await Promise.all([api.listProjects(), api.listSharedProjects()]);
  return [
    ...owned.map((p) => ({ ...p, isShared: false })),
    ...shared.map((p) => ({ ...p, isShared: true })),
  ];
}

/** Throws what every command shares, and returns the message of a failure of this request alone. */
function loadErrorMessage(err: unknown): string {
  if (sharedFailure(err)) throw err;
  return parseConvexError(err).message;
}

/**
 * A project that loads only in part keeps what it has, with the first error in `loadError`.
 * An archived or restricted project is refused by the server, which is its state and not an error.
 */
export async function loadProjectTree(
  api: ProjectTreeApi,
  onStage?: (stage: "environments" | "folders") => void,
  projectId?: string,
): Promise<ProjectWithDetails[]> {
  const projects = (await listAllProjects(api)).filter((p) => !projectId || p.id === projectId);

  onStage?.("environments");
  const withEnvironments = await Promise.all(
    projects.map(async (project) => {
      const errors: string[] = [];
      const [environments, organizationAccess] = await Promise.all([
        api.getProjectEnvironments(project.id).catch((err): Environment[] => {
          errors.push(loadErrorMessage(err));
          return [];
        }),
        // The server refuses this request for an archived project.
        project.organizationId && !project.isArchived
          ? api
              .getProject(project.id)
              .then((details) => details.organizationAccess ?? null)
              .catch((err) => {
                errors.push(loadErrorMessage(err));
                return null;
              })
          : null,
      ]);
      return { project: { ...project, organizationAccess }, environments, errors };
    }),
  );

  onStage?.("folders");
  return Promise.all(
    withEnvironments.map(async ({ project, environments, errors }) => {
      const withFolders = await Promise.all(
        environments.map(async (env) => {
          const folders = await api
            .getEnvironmentData(env.id)
            .then((data) => data.folders)
            .catch((err): Folder[] => {
              errors.push(loadErrorMessage(err));
              return [];
            });
          return { ...env, folders };
        }),
      );
      const [loadError] = project.isArchived || project.isRestricted ? [] : errors;
      return {
        ...project,
        environments: withFolders,
        ...(loadError === undefined ? {} : { loadError }),
      };
    }),
  );
}
