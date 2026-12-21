import * as p from "@clack/prompts";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import { printJson } from "../lib/json";
import {
  confirmAction,
  createSpinner,
  defaultResourceDeps,
  requireName,
  requireProjectId,
  requireUserSession,
  type ResourceCommandDeps,
  reportResourceError,
  resolveEnvironment,
  resolveFolder,
} from "../lib/resources";

export interface FolderCreateOptions {
  environment: string;
  project?: string;
  json?: boolean;
}

export interface FolderRenameOptions {
  environment: string;
  project?: string;
  json?: boolean;
}

export interface FolderDeleteOptions {
  environment: string;
  project?: string;
  json?: boolean;
  yes?: boolean;
}

export async function folderCreate(
  name: string,
  options: FolderCreateOptions,
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const folderName = requireName(name, "Folder");
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(api, projectId, options.environment);

    spinner.text = "Creating folder...";
    const created = await api.createFolder({
      environmentId: environment.id,
      name: folderName,
    });

    trackEvent("cli_command_executed", { command: "folder_create", json });
    if (json) {
      spinner.stop();
      printJson({
        id: created.id,
        name: folderName,
        environmentId: environment.id,
        projectId,
      });
      return;
    }
    spinner.succeed(
      pc.green(`Created folder "${folderName}" in environment "${environment.name}"`),
    );
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function folderRename(
  folderReference: string,
  name: string,
  options: FolderRenameOptions,
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const folderName = requireName(name, "Folder");
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(api, projectId, options.environment);

    spinner.text = "Resolving folder...";
    const folder = await resolveFolder(api, environment, folderReference);

    spinner.text = "Renaming folder...";
    await api.updateFolder({ folderId: folder.id, name: folderName });

    trackEvent("cli_command_executed", { command: "folder_rename", json });
    if (json) {
      spinner.stop();
      printJson({
        id: folder.id,
        name: folderName,
        environmentId: environment.id,
        projectId,
      });
      return;
    }
    spinner.succeed(pc.green(`Renamed folder "${folder.name}" to "${folderName}"`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function folderDelete(
  folderReference: string,
  options: FolderDeleteOptions,
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(api, projectId, options.environment);

    spinner.text = "Resolving folder...";
    const folder = await resolveFolder(api, environment, folderReference);

    spinner.stop();
    const confirmed = await confirmAction(
      `Delete folder "${folder.name}" in environment "${environment.name}"?`,
      options,
      deps,
    );
    if (!confirmed) {
      p.cancel("Cancelled. Nothing was deleted.");
      return;
    }

    spinner.start("Deleting folder...");
    await api.deleteFolder(folder.id);

    trackEvent("cli_command_executed", { command: "folder_delete", json });
    if (json) {
      spinner.stop();
      printJson({
        id: folder.id,
        name: folder.name,
        environmentId: environment.id,
        projectId,
        deleted: true,
      });
      return;
    }
    spinner.succeed(pc.green(`Deleted folder "${folder.name}"`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

const PROJECT_OPTION = "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)";
const ENVIRONMENT_OPTION = "Environment name (required)";

export function registerFolderCommands(program: Command): void {
  const folder = program.command("folder").description("Create, rename, and delete folders");

  folder
    .command("create")
    .description("Create a folder in an environment")
    .argument("<name>", "Folder name")
    .requiredOption("-e, --environment <name>", ENVIRONMENT_OPTION)
    .option("-p, --project <id>", PROJECT_OPTION)
    .option("--json", "Output machine-readable JSON")
    .action((name: string, options: FolderCreateOptions) => folderCreate(name, options));

  folder
    .command("rename")
    .description("Rename a folder")
    .argument("<folder>", "Folder name or ID")
    .argument("<name>", "New folder name")
    .requiredOption("-e, --environment <name>", ENVIRONMENT_OPTION)
    .option("-p, --project <id>", PROJECT_OPTION)
    .option("--json", "Output machine-readable JSON")
    .action((folderReference: string, name: string, options: FolderRenameOptions) =>
      folderRename(folderReference, name, options),
    );

  folder
    .command("delete")
    .description("Delete an empty folder")
    .argument("<folder>", "Folder name or ID")
    .requiredOption("-e, --environment <name>", ENVIRONMENT_OPTION)
    .option("-p, --project <id>", PROJECT_OPTION)
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((folderReference: string, options: FolderDeleteOptions) =>
      folderDelete(folderReference, options),
    );
}
