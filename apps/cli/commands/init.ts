import * as p from "@clack/prompts";
import { createLogger, trackEvent } from "@repo/logger";
import pc from "picocolors";
import { getApi } from "../lib/api";
import { getErrorMessage, hasActiveSession, isAuthError } from "../lib/cli";
import {
  configExists,
  createConfig,
  createRelicDir,
  getConfigFilePath,
  saveConfig,
} from "../lib/config";
import { listAllProjects, type ProjectSummary } from "../lib/projects";
import { exitWithTelemetry } from "../lib/telemetry";

const log = createLogger("cli");

function projectLabel(project: ProjectSummary): string {
  const origin = project.organizationName ?? (project.isShared ? "shared" : null);
  return origin ? `${project.name} ${pc.dim(`(${origin})`)}` : project.name;
}

export default async function init() {
  p.intro(pc.bgCyan(pc.black(" relic init ")));

  if (await configExists()) {
    p.log.warn(pc.yellow("Already initialized"));
    p.outro(pc.dim("Delete relic.toml to re-initialize"));
    return;
  }

  const spinner = p.spinner();
  spinner.start("Checking authentication...");

  if (!(await hasActiveSession())) {
    spinner.error("Not logged in");
    p.log.error(pc.yellow("Not logged in"));
    p.outro(pc.dim("Run `relic login` to authenticate"));
    process.exit(1);
  }

  spinner.message("Loading projects...");

  try {
    const allProjects = (await listAllProjects(getApi())).filter((project) => !project.isArchived);

    spinner.stop("Projects loaded");

    if (allProjects.length === 0) {
      p.log.warn(pc.yellow("No projects found. Run `relic` to open the TUI and create a project"));
      process.exit(1);
    }

    const selectedProjectId = await p.select({
      message: "Select a project",
      options: allProjects.map((project) => ({
        value: project.id,
        label: projectLabel(project),
      })),
    });

    if (p.isCancel(selectedProjectId)) {
      p.cancel("Operation cancelled");
      process.exit(0);
    }

    const selectedProject = allProjects.find((p) => p.id === selectedProjectId);
    if (!selectedProject) {
      p.log.error(pc.red("Failed to find selected project"));
      process.exit(1);
    }

    spinner.start("Saving configuration...");
    const config = createConfig(selectedProject.id);
    await saveConfig(config);
    await createRelicDir();
    spinner.stop("Configuration saved");

    trackEvent("cli_project_initialized", { success: true });
    p.log.success(pc.green(`Initialized Relic for ${selectedProject.name}`));
    p.outro(pc.dim(`Config saved to ${getConfigFilePath()}`));
  } catch (err) {
    spinner.error("Failed");

    if (isAuthError(err)) {
      p.log.error(pc.yellow("Not logged in"));
      p.outro(pc.dim("Run `relic login` to authenticate"));
      process.exit(1);
    }

    log.error("Init failed", err);
    trackEvent("cli_project_initialized", { success: false });
    const message = getErrorMessage(err, "Failed to initialize");
    p.log.error(pc.red(`Error: ${message}`));
    await exitWithTelemetry(1);
  }
}
