import { createProjectKey } from "@repo/crypto";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import type { CreateProjectResult, OrganizationAccess } from "../lib/api";
import { NO_KEYS_MESSAGE } from "../lib/cli";
import { printJson } from "../lib/json";
import {
  confirmAction,
  createSpinner,
  defaultResourceDeps,
  parseOrganizationAccess,
  requireName,
  requireUserSession,
  type ResourceCommandDeps,
  ResourceCommandError,
  reportResourceError,
  resolveManagedProject,
  resolveOrganization,
} from "../lib/resources";
import * as ui from "../lib/ui";

export interface ProjectCreateOptions {
  json?: boolean;
  yes?: boolean;
  org?: string;
  access?: string;
}

export interface ProjectMoveOptions {
  json?: boolean;
  yes?: boolean;
  org?: string;
  access?: string;
}

export interface ProjectAccessOptions {
  json?: boolean;
}

export interface ProjectRenameOptions {
  json?: boolean;
}

export interface ProjectArchiveOptions {
  json?: boolean;
  yes?: boolean;
}

export interface ProjectUnarchiveOptions {
  json?: boolean;
  yes?: boolean;
}

export async function projectCreate(
  name: string,
  options: ProjectCreateOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const projectName = requireName(name, "Project");
    if (options.access !== undefined && options.org === undefined) {
      throw new ResourceCommandError("--access needs --org.", "invalid_option");
    }
    const access =
      options.access === undefined ? undefined : parseOrganizationAccess(options.access);
    await requireUserSession(deps);

    const api = deps.api();
    const organization =
      options.org === undefined ? null : await resolveOrganization(api, options.org);
    const organizationArgs = organization
      ? {
          organizationId: organization.id,
          ...(access === undefined ? {} : { organizationAccess: access }),
        }
      : {};
    spinner.text = "Preparing project key...";
    const user = await api.getFullUser();
    if (!user.publicKey || !user.encryptedPrivateKey) {
      throw new ResourceCommandError(NO_KEYS_MESSAGE, "failed");
    }

    // NOTE: Same project key generation and wrapping as the TUI's create flow.
    const { encryptedProjectKey } = await createProjectKey(user.publicKey);

    spinner.text = `Creating project "${projectName}"...`;
    let result: CreateProjectResult = await api.createProject({
      name: projectName,
      encryptedProjectKey,
      ...organizationArgs,
      ...(options.yes ? { confirmPayment: true } : {}),
    });

    if (result.status === "requiresConfirmation" && !options.yes) {
      const message =
        result.message ?? `Creating project "${projectName}" adds a paid project. Continue?`;
      if (json || !deps.isInteractive()) {
        throw new ResourceCommandError(
          `${message} Re-run with --yes to confirm.`,
          "invalid_option",
          { confirmation: "payment", confirmationMessage: message },
        );
      }
      spinner.stop();
      const confirmed = await deps.confirm(message);
      if (!confirmed) {
        ui.out.note("Cancelled. Nothing was created.");
        return;
      }
      spinner.start(`Creating project "${projectName}"...`);
      result = await api.createProject({
        name: projectName,
        encryptedProjectKey,
        ...organizationArgs,
        confirmPayment: true,
      });
    }

    if (result.status === "requiresProPlan") {
      const message =
        result.message ?? "Project limit reached. Upgrade to Pro to create more projects.";
      throw new ResourceCommandError(
        result.checkoutUrl ? `${message} Upgrade at: ${result.checkoutUrl}` : message,
        "plan_required",
        result.checkoutUrl ? { upgradeUrl: result.checkoutUrl } : {},
      );
    }
    if (result.status === "requiresConfirmation") {
      throw new ResourceCommandError(
        result.message ?? "This project needs payment confirmation.",
        "invalid_option",
      );
    }
    if (result.status !== "success") {
      throw new ResourceCommandError("Failed to create project.", "failed");
    }

    trackEvent("cli_command_executed", { command: "project_create", json });
    if (json) {
      spinner.stop();
      printJson({
        id: result.projectId,
        name: projectName,
        ...(organization
          ? { organizationId: organization.id, organizationAccess: access ?? "none" }
          : {}),
      });
      return;
    }
    const location = organization ? ` in "${organization.name}"` : "";
    spinner.succeed(`Created project "${projectName}"${location} (${result.projectId})`);
    if (organization) ui.out.detail(describeAccess(access ?? "none"));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

function describeAccess(access: OrganizationAccess): string {
  if (access === "none") {
    return "Organization admins and the members you add can open it. Give waiting admins access with `relic org approve`.";
  }
  const role = access === "editor" ? "view and edit" : "view";
  return `Every member can ${role} it once you give them access with \`relic org approve\`.`;
}

export async function projectMove(
  projectReference: string,
  options: ProjectMoveOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const access = parseOrganizationAccess(options.access ?? "none");
    await requireUserSession(deps);

    const api = deps.api();
    spinner.text = "Resolving project...";
    const [project, organization] = await Promise.all([
      resolveManagedProject(api, projectReference),
      resolveOrganization(api, options.org),
    ]);

    spinner.stop();
    const confirmed = await confirmAction(
      `Move "${project.name}" to ${organization.name}? Its admins will be able to manage the project, and you can't move it back.`,
      options,
      deps,
    );
    if (!confirmed) {
      ui.out.note("Cancelled. Nothing was moved.");
      return;
    }

    spinner.start("Moving project...");
    await api.moveProjectToOrganization({
      projectId: project.id,
      organizationId: organization.id,
      organizationAccess: access,
    });

    trackEvent("cli_command_executed", { command: "project_move", json });
    if (json) {
      spinner.stop();
      printJson({
        id: project.id,
        name: project.name,
        organizationId: organization.id,
        organizationAccess: access,
      });
      return;
    }
    spinner.succeed(`Moved "${project.name}" to "${organization.name}"`);
    ui.out.detail(describeAccess(access));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function projectAccess(
  projectReference: string,
  accessValue: string,
  options: ProjectAccessOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const access = parseOrganizationAccess(accessValue);
    await requireUserSession(deps);

    const api = deps.api();
    spinner.text = "Resolving project...";
    const project = await resolveManagedProject(api, projectReference);
    if (!project.organizationId) {
      throw new ResourceCommandError(
        `Project "${project.name}" doesn't belong to an organization. Move it with \`relic project move\`.`,
        "invalid_option",
      );
    }

    spinner.text = "Updating access...";
    await api.updateProject({ projectId: project.id, organizationAccess: access });

    trackEvent("cli_command_executed", { command: "project_access", json });
    if (json) {
      spinner.stop();
      printJson({ id: project.id, name: project.name, organizationAccess: access });
      return;
    }
    spinner.succeed(`Updated access to "${project.name}"`);
    ui.out.detail(describeAccess(access));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function projectRename(
  projectReference: string,
  name: string,
  options: ProjectRenameOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const projectName = requireName(name, "Project");
    await requireUserSession(deps);

    const api = deps.api();
    spinner.text = "Resolving project...";
    const project = await resolveManagedProject(api, projectReference);

    spinner.text = "Renaming project...";
    await api.updateProject({ projectId: project.id, name: projectName });

    trackEvent("cli_command_executed", { command: "project_rename", json });
    if (json) {
      spinner.stop();
      printJson({ id: project.id, name: projectName });
      return;
    }
    spinner.succeed(`Renamed project "${project.name}" to "${projectName}"`);
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function projectArchive(
  projectReference: string,
  options: ProjectArchiveOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    await requireUserSession(deps);

    const api = deps.api();
    spinner.text = "Resolving project...";
    const project = await resolveManagedProject(api, projectReference);

    spinner.stop();
    const confirmed = await confirmAction(`Archive project "${project.name}"?`, options, deps);
    if (!confirmed) {
      ui.out.note("Cancelled. Nothing was archived.");
      return;
    }

    spinner.start("Archiving project...");
    await api.archiveProject(project.id);

    trackEvent("cli_command_executed", { command: "project_archive", json });
    if (json) {
      spinner.stop();
      printJson({ id: project.id, name: project.name, isArchived: true });
      return;
    }
    spinner.succeed(`Archived project "${project.name}"`);
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function projectUnarchive(
  projectReference: string,
  options: ProjectUnarchiveOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    await requireUserSession(deps);

    const api = deps.api();
    spinner.text = "Resolving project...";
    const project = await resolveManagedProject(api, projectReference);

    spinner.text = "Unarchiving project...";
    let result = await api.unarchiveProject({
      projectId: project.id,
      ...(options.yes ? { confirmPayment: true } : {}),
    });

    if (result.status === "requiresConfirmation" && !options.yes) {
      const message =
        result.message ?? `Unarchiving project "${project.name}" adds a paid project. Continue?`;
      if (json || !deps.isInteractive()) {
        throw new ResourceCommandError(
          `${message} Re-run with --yes to confirm.`,
          "invalid_option",
          { confirmation: "payment", confirmationMessage: message },
        );
      }
      spinner.stop();
      const confirmed = await deps.confirm(message);
      if (!confirmed) {
        ui.out.note("Cancelled. Nothing was unarchived.");
        return;
      }
      spinner.start("Unarchiving project...");
      result = await api.unarchiveProject({ projectId: project.id, confirmPayment: true });
    }

    if (result.status === "requiresConfirmation") {
      throw new ResourceCommandError(
        result.message ?? "This project needs payment confirmation.",
        "invalid_option",
      );
    }

    trackEvent("cli_command_executed", { command: "project_unarchive", json });
    if (json) {
      spinner.stop();
      printJson({ id: project.id, name: project.name, isArchived: false });
      return;
    }
    spinner.succeed(`Unarchived project "${project.name}"`);
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export function registerProjectCommands(program: Command): void {
  const project = program
    .command("project")
    .description("Create, rename, move, archive, and unarchive projects");

  project
    .command("create")
    .description("Create a project and generate its encryption key")
    .argument("<name>", "Project name")
    .option("--json", "Output machine-readable JSON")
    .option("-y, --yes", "Confirm paid project creation without prompting")
    .option("--org <organization>", "Create it in an organization (ID, slug, or name)")
    .option("--access <level>", "What every member gets: none, viewer, or editor (default: none)")
    .action((name: string, options: ProjectCreateOptions) => projectCreate(name, options));

  project
    .command("rename")
    .description("Rename a project")
    .argument("<project>", "Project ID, name, or slug")
    .argument("<name>", "New project name")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, name: string, options: ProjectRenameOptions) =>
      projectRename(projectReference, name, options),
    );

  project
    .command("move")
    .description("Move a personal project into an organization")
    .argument("<project>", "Project ID, name, or slug")
    .option("--org <organization>", "Organization ID, slug, or name")
    .option("--access <level>", "What every member gets: none, viewer, or editor (default: none)")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, options: ProjectMoveOptions) =>
      projectMove(projectReference, options),
    );

  project
    .command("access")
    .description("Set what every organization member can do in a project")
    .argument("<project>", "Project ID, name, or slug")
    .argument("<level>", "none, viewer, or editor")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, level: string, options: ProjectAccessOptions) =>
      projectAccess(projectReference, level, options),
    );

  project
    .command("archive")
    .description("Archive a project")
    .argument("<project>", "Project ID, name, or slug")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, options: ProjectArchiveOptions) =>
      projectArchive(projectReference, options),
    );

  project
    .command("unarchive")
    .description("Unarchive a project")
    .argument("<project>", "Project ID, name, or slug")
    .option("-y, --yes", "Confirm a paid project without prompting")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, options: ProjectUnarchiveOptions) =>
      projectUnarchive(projectReference, options),
    );
}
