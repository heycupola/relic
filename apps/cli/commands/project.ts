import * as p from "@clack/prompts";
import { createProjectKey } from "@repo/crypto";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import type { CreateProjectResult } from "../lib/api";
import { NO_KEYS_MESSAGE } from "../lib/cli";
import { printJson } from "../lib/json";
import {
  confirmAction,
  createSpinner,
  defaultResourceDeps,
  requireName,
  requireUserSession,
  type ResourceCommandDeps,
  ResourceCommandError,
  reportResourceError,
  resolveOwnedProject,
} from "../lib/resources";

export interface ProjectCreateOptions {
  json?: boolean;
  yes?: boolean;
}

export interface ProjectRenameOptions {
  json?: boolean;
}

export interface ProjectArchiveOptions {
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
    await requireUserSession(deps);

    const api = deps.api();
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
      ...(options.yes ? { confirmPayment: true } : {}),
    });

    if (result.status === "requiresConfirmation" && !options.yes) {
      const message =
        result.message ?? `Creating project "${projectName}" adds a paid project. Continue?`;
      if (json || !deps.isInteractive()) {
        throw new ResourceCommandError(
          `${message} Re-run with --yes to confirm.`,
          "invalid_option",
        );
      }
      spinner.stop();
      const confirmed = await deps.confirm(message);
      if (!confirmed) {
        p.cancel("Cancelled. Nothing was created.");
        return;
      }
      spinner.start(`Creating project "${projectName}"...`);
      result = await api.createProject({
        name: projectName,
        encryptedProjectKey,
        confirmPayment: true,
      });
    }

    if (result.status === "requiresProPlan") {
      const message =
        result.message ?? "Project limit reached. Upgrade to Pro to create more projects.";
      throw new ResourceCommandError(
        result.checkoutUrl ? `${message} Upgrade at: ${result.checkoutUrl}` : message,
        "failed",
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
      printJson({ id: result.projectId, name: projectName });
      return;
    }
    spinner.succeed(pc.green(`Created project "${projectName}" (${result.projectId})`));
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
    const project = await resolveOwnedProject(api, projectReference);

    spinner.text = "Renaming project...";
    await api.updateProject({ projectId: project.id, name: projectName });

    trackEvent("cli_command_executed", { command: "project_rename", json });
    if (json) {
      spinner.stop();
      printJson({ id: project.id, name: projectName });
      return;
    }
    spinner.succeed(pc.green(`Renamed project "${project.name}" to "${projectName}"`));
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
    const project = await resolveOwnedProject(api, projectReference);

    spinner.stop();
    const confirmed = await confirmAction(`Archive project "${project.name}"?`, options, deps);
    if (!confirmed) {
      p.cancel("Cancelled. Nothing was archived.");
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
    spinner.succeed(pc.green(`Archived project "${project.name}"`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export function registerProjectCommands(program: Command): void {
  const project = program.command("project").description("Create, rename, and archive projects");

  project
    .command("create")
    .description("Create a project and generate its encryption key")
    .argument("<name>", "Project name")
    .option("--json", "Output machine-readable JSON")
    .option("-y, --yes", "Confirm paid project creation without prompting")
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
    .command("archive")
    .description("Archive a project")
    .argument("<project>", "Project ID, name, or slug")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((projectReference: string, options: ProjectArchiveOptions) =>
      projectArchive(projectReference, options),
    );
}
