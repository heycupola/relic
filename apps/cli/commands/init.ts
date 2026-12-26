import * as p from "@clack/prompts";
import { createLogger, trackEvent } from "@repo/logger";
import pc from "picocolors";
import { getApi } from "../lib/api";
import { getErrorMessage, hasActiveSession, isAuthError, printNotLoggedIn } from "../lib/cli";
import {
  configExists,
  createConfig,
  createRelicDir,
  getConfigFilePath,
  saveConfig,
} from "../lib/config";
import { listAllProjects, type ProjectSummary } from "../lib/projects";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

function projectLabel(project: ProjectSummary): string {
  const origin = project.organizationName ?? (project.isShared ? "shared" : null);
  return origin ? `${project.name}${ui.GUTTER}${pc.dim(origin)}` : project.name;
}

export default async function init() {
  if (await configExists()) {
    ui.out.warn(
      `Already initialized. Delete ${getConfigFilePath()} to link this directory to another project.`,
    );
    return;
  }

  const spinner = ora("Checking authentication...").start();

  if (!(await hasActiveSession())) {
    spinner.stop();
    printNotLoggedIn(ui.out);
    process.exit(1);
  }

  spinner.text = "Loading projects...";

  try {
    const allProjects = (await listAllProjects(getApi())).filter((project) => !project.isArchived);

    spinner.stop();

    if (allProjects.length === 0) {
      ui.out.warn("No projects found. Run `relic` to open the terminal UI and create one.");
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
      ui.out.note(`Cancelled. No ${getConfigFilePath()} was written.`);
      process.exit(0);
    }

    const selectedProject = allProjects.find((p) => p.id === selectedProjectId);
    if (!selectedProject) {
      ui.out.fail("Failed to find selected project");
      process.exit(1);
    }

    spinner.start("Saving configuration...");
    const config = createConfig(selectedProject.id);
    await saveConfig(config);
    await createRelicDir();
    spinner.stop();

    trackEvent("cli_project_initialized", { success: true });
    ui.out.ok(`Linked this directory to "${selectedProject.name}"`);
    ui.out.detail(`Config saved to ${getConfigFilePath()}`);
  } catch (err) {
    spinner.stop();

    if (isAuthError(err)) {
      printNotLoggedIn(ui.out);
      process.exit(1);
    }

    log.error("Init failed", err);
    trackEvent("cli_project_initialized", { success: false });
    ui.out.fail(getErrorMessage(err, "Failed to initialize"));
    await exitWithTelemetry(1);
  }
}
