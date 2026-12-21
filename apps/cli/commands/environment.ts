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
} from "../lib/resources";

export interface EnvironmentCreateOptions {
  project?: string;
  json?: boolean;
}

export interface EnvironmentRenameOptions {
  project?: string;
  json?: boolean;
}

export interface EnvironmentDeleteOptions {
  project?: string;
  json?: boolean;
  yes?: boolean;
}

export async function environmentCreate(
  name: string,
  options: EnvironmentCreateOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const environmentName = requireName(name, "Environment");
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);

    spinner.text = "Creating environment...";
    const created = await deps.api().createEnvironment({ projectId, name: environmentName });

    trackEvent("cli_command_executed", { command: "environment_create", json });
    if (json) {
      spinner.stop();
      printJson({ id: created.id, name: environmentName, projectId });
      return;
    }
    spinner.succeed(pc.green(`Created environment "${environmentName}" (${created.id})`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function environmentRename(
  environmentReference: string,
  name: string,
  options: EnvironmentRenameOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    const environmentName = requireName(name, "Environment");
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(api, projectId, environmentReference);

    spinner.text = "Renaming environment...";
    await api.updateEnvironment({ environmentId: environment.id, name: environmentName });

    trackEvent("cli_command_executed", { command: "environment_rename", json });
    if (json) {
      spinner.stop();
      printJson({ id: environment.id, name: environmentName, projectId });
      return;
    }
    spinner.succeed(pc.green(`Renamed environment "${environment.name}" to "${environmentName}"`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export async function environmentDelete(
  environmentReference: string,
  options: EnvironmentDeleteOptions = {},
  deps: ResourceCommandDeps = defaultResourceDeps,
): Promise<void> {
  const json = !!options.json;
  const spinner = createSpinner(json, "Checking authentication...");

  try {
    await requireUserSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Resolving environment...";
    const environment = await resolveEnvironment(api, projectId, environmentReference);

    spinner.stop();
    const confirmed = await confirmAction(
      `Delete environment "${environment.name}"?`,
      options,
      deps,
    );
    if (!confirmed) {
      p.cancel("Cancelled. Nothing was deleted.");
      return;
    }

    spinner.start("Deleting environment...");
    await api.deleteEnvironment(environment.id);

    trackEvent("cli_command_executed", { command: "environment_delete", json });
    if (json) {
      spinner.stop();
      printJson({
        id: environment.id,
        name: environment.name,
        projectId,
        deleted: true,
      });
      return;
    }
    spinner.succeed(pc.green(`Deleted environment "${environment.name}"`));
  } catch (err) {
    return reportResourceError(err, json, spinner, deps);
  }
}

export function registerEnvironmentCommands(program: Command): void {
  const environment = program
    .command("environment")
    .description("Create, rename, and delete project environments (use `relic env` for previews)");

  environment
    .command("create")
    .description("Create an environment in a project")
    .argument("<name>", "Environment name")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((name: string, options: EnvironmentCreateOptions) => environmentCreate(name, options));

  environment
    .command("rename")
    .description("Rename an environment")
    .argument("<environment>", "Environment name or ID")
    .argument("<name>", "New environment name")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((environmentReference: string, name: string, options: EnvironmentRenameOptions) =>
      environmentRename(environmentReference, name, options),
    );

  environment
    .command("delete")
    .description("Delete an empty environment")
    .argument("<environment>", "Environment name or ID")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((environmentReference: string, options: EnvironmentDeleteOptions) =>
      environmentDelete(environmentReference, options),
    );
}
