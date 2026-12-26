import { trackEvent } from "@repo/logger";
import pc from "picocolors";
import { getApi } from "../lib/api";
import {
  getErrorMessage,
  hasActiveSession,
  isAuthError,
  NOT_LOGGED_IN_MESSAGE,
  printNotLoggedIn,
} from "../lib/cli";
import { type Failure, toJsonFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import { loadProjectTree, type ProjectWithDetails } from "../lib/projects";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

/** A project's exceptions, beside its name: where it lives if not with you, and if it is archived. */
function projectLabel(project: ProjectWithDetails): string {
  const badges = [
    project.organizationName ?? (project.isShared ? "shared" : null),
    project.isArchived ? "archived" : null,
  ].filter(Boolean);
  const name = project.isArchived ? pc.dim(project.name) : pc.bold(project.name);
  return badges.length > 0 ? `${name}${ui.GUTTER}${pc.dim(badges.join(", "))}` : name;
}

/** One tree for each project: its environments, and their folders. */
export function renderProjectTree(projects: ProjectWithDetails[], to: ui.Printer = ui.out): void {
  if (projects.length === 0) {
    to.note("No projects yet. Run `relic` to open the terminal UI and create one.");
    return;
  }

  projects.forEach((project, index) => {
    if (index > 0) to.blank();
    to.tree({
      label: projectLabel(project),
      children: project.environments.map((env) => ({
        label: env.name,
        children: env.folders.map((folder) => ({ label: pc.dim(`${folder.name}/`) })),
      })),
    });
  });
}

export interface ProjectsOptions {
  json?: boolean;
  project?: string;
}

export function toProjectsJson(projects: ProjectWithDetails[]) {
  return projects.map((project) => ({
    id: project.id,
    name: project.name,
    slug: project.slug,
    isShared: project.isShared,
    isArchived: project.isArchived,
    organization: project.organizationId
      ? { id: project.organizationId, name: project.organizationName ?? null }
      : null,
    canEdit: project.canEdit ?? !project.isShared,
    canManage: project.canManage ?? !project.isShared,
    isRestricted: project.isRestricted,
    organizationAccess: project.organizationAccess ?? null,
    ...(project.loadError === undefined ? {} : { loadError: project.loadError }),
    environments: project.environments.map((env) => ({
      id: env.id,
      name: env.name,
      color: env.color ?? null,
      isProtected: env.isProtected ?? false,
      rotateEveryDays: env.rotateEveryDays ?? null,
      folders: env.folders.map((folder) => ({ id: folder.id, name: folder.name })),
    })),
  }));
}

export default async function projects(options: ProjectsOptions = {}) {
  const json = !!options.json;
  const spinner = json ? null : ora("Connecting...").start();

  const notLoggedIn = async (): Promise<never> => {
    if (json) {
      printJsonError("not_logged_in", NOT_LOGGED_IN_MESSAGE);
    } else {
      spinner?.stop();
      printNotLoggedIn();
    }
    return exitWithTelemetry(1);
  };

  try {
    if (!(await hasActiveSession())) {
      await notLoggedIn();
    }

    if (spinner) spinner.text = "Fetching projects...";
    const projectTree = await loadProjectTree(
      getApi(),
      (stage) => {
        if (spinner) {
          spinner.text =
            stage === "environments" ? "Fetching environments..." : "Fetching folders...";
        }
      },
      options.project,
    );

    trackEvent("cli_command_executed", { command: "projects", count: projectTree.length, json });
    spinner?.stop();

    if (json) {
      if (options.project && projectTree.length === 0) {
        printJsonError("project_not_found", `Project "${options.project}" not found`);
        return exitWithTelemetry(1);
      }
      printJson(toProjectsJson(projectTree));
      return;
    }
    renderProjectTree(projectTree);
  } catch (err) {
    const message = getErrorMessage(err, "Failed to fetch projects");
    if (json) {
      const own: Failure = isAuthError(err)
        ? { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE }
        : { code: "failed", message };
      const failure = toJsonFailure(err, own);
      printJsonError(failure.code, failure.message);
    } else if (isAuthError(err)) {
      return notLoggedIn();
    } else {
      spinner?.fail(message);
    }
    await exitWithTelemetry(1);
  }
}
