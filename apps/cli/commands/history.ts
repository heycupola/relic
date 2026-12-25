import * as p from "@clack/prompts";
import { createLogger, trackEvent } from "@repo/logger";
import { getApi, type ProtectedApi, type SecretHistory } from "../lib/api";
import {
  hasActiveSession,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { decryptSecretValue, getProjectKey } from "../lib/crypto";
import {
  buildHistoryRows,
  type HistoryRow,
  parseVersion,
  renderHistoryTable,
  toHistoryJson,
} from "../lib/history";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

export interface HistoryOptions {
  environment: string;
  folder?: string;
  project?: string;
  reveal?: boolean;
  json?: boolean;
  yes?: boolean;
  grant?: string;
}

export interface RollbackOptions {
  environment: string;
  folder?: string;
  project?: string;
  to: string;
  yes?: boolean;
}

class CommandError extends Error {}

async function resolveProjectId(options: { project?: string }): Promise<string> {
  const projectId = await resolveProjectIdWithConfig(options.project);
  if (!projectId) throw new CommandError(PROJECT_ID_REQUIRED_MESSAGE);
  return projectId;
}

async function ensureSession(): Promise<void> {
  if (!(await hasActiveSession())) throw new CommandError(NOT_LOGGED_IN_MESSAGE);
}

async function confirmOrExit(message: string, yes: boolean | undefined): Promise<void> {
  if (yes) return;

  if (!process.stdin.isTTY) {
    throw new CommandError("Confirmation required. Re-run with --yes in non-interactive shells.");
  }

  const confirmed = await p.confirm({ message, initialValue: false });
  if (p.isCancel(confirmed) || !confirmed) {
    ui.out.note("Cancelled");
    await exitWithTelemetry(0);
  }
}

async function decryptRows(
  api: ProtectedApi,
  history: SecretHistory,
  rows: HistoryRow[],
): Promise<Map<number, string>> {
  const user = await api.getFullUser();
  if (!user.encryptedPrivateKey || !user.salt) {
    throw new CommandError("No encryption keys found. Run 'relic' to set up your keys first.");
  }

  const projectKey = await getProjectKey(
    history.encryptedProjectKey,
    user.encryptedPrivateKey,
    user.salt,
  );

  const values = new Map<number, string>();
  for (const row of rows) {
    if (row.version === null || !row.encryptedValue) continue;
    const value = await decryptSecretValue(projectKey, row.encryptedValue, {
      key: row.key,
      environmentId: history.secret.environmentId,
      folderId: history.secret.folderId,
    });
    values.set(row.version, value);
  }
  return values;
}

function locationLabel(options: { environment: string; folder?: string }): string {
  return options.folder ? `${options.environment}/${options.folder}` : options.environment;
}

export async function history(key: string, options: HistoryOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();

  try {
    await ensureSession();
    const projectId = await resolveProjectId(options);
    const api = getApi();

    if (spinner) spinner.text = "Fetching history...";
    const result = await api.getSecretHistory({
      projectId,
      environmentName: options.environment,
      folderName: options.folder,
      key,
    });
    const rows = buildHistoryRows(result);
    spinner?.stop();

    let values: Map<number, string> | null = null;
    if (options.reveal) {
      await confirmOrExit(
        `Decrypt and print ${rows.length} value${rows.length !== 1 ? "s" : ""} of ${key} to this terminal?`,
        options.yes,
      );
      // Revealing goes through the audited mutation, which also enforces protected environments.
      const revealed = await api.revealSecretHistory({
        projectId,
        environmentName: options.environment,
        folderName: options.folder,
        key,
        authorizationId: options.grant,
      });
      values = await decryptRows(api, revealed, buildHistoryRows(revealed));
    }

    trackEvent("cli_command_executed", {
      command: "history",
      count: rows.length,
      revealed: !!options.reveal,
    });

    if (options.json) {
      console.log(JSON.stringify(toHistoryJson(result, rows, values, options), null, 2));
      return;
    }

    for (const line of renderHistoryTable(rows, values, Date.now(), ui.terminalWidth())) {
      ui.out.line(line);
    }
    ui.out.blank();

    const folderFlag = options.folder ? ` -f ${options.folder}` : "";
    const restore = `relic rollback ${key} -e ${options.environment}${folderFlag} --to <version>`;
    if (result.versions.length === 0) {
      ui.out.hint("No previous versions yet. History starts with the next change.");
    } else if (result.secret.isDeleted) {
      ui.out.warn(`${key} is deleted. Restore it with \`${restore}\`.`);
    } else {
      // The limit is worth a word only once it has dropped a version.
      const kept =
        result.versions.length >= result.retentionLimit
          ? `Only the last ${result.retentionLimit} versions are kept. `
          : "";
      ui.out.hint(`${kept}Roll back with \`${restore}\``);
    }
  } catch (err) {
    log.error("History failed", err);
    if (spinner) {
      spinner.fail(parseConvexError(err).message);
    } else {
      ui.err.fail(parseConvexError(err).message);
    }
    await exitWithTelemetry(1);
  }
}

export async function rollback(key: string, options: RollbackOptions): Promise<void> {
  const version = parseVersion(options.to);
  if (version === null) {
    ui.err.fail("--to must be a version number, e.g. --to 3");
    return exitWithTelemetry(1);
  }

  const spinner = ora("Checking authentication...").start();

  try {
    await ensureSession();
    const projectId = await resolveProjectId(options);
    const api = getApi();

    spinner.text = "Fetching history...";
    const result = await api.getSecretHistory({
      projectId,
      environmentName: options.environment,
      folderName: options.folder,
      key,
    });

    if (!result.secret.isDeleted && result.secret.currentVersion === version) {
      spinner.info(`v${version} is already the current value of ${key}`);
      return;
    }

    const target = result.versions.find((entry) => entry.version === version);
    if (!target) {
      const available = result.versions.map((entry) => `v${entry.version}`).join(", ");
      throw new CommandError(
        available
          ? `Version ${version} not found. Available versions: ${available}`
          : `${key} has no previous versions to roll back to`,
      );
    }
    spinner.stop();

    const action = result.secret.isDeleted ? "Restore deleted secret" : "Roll back";
    await confirmOrExit(
      `${action} ${key} in ${locationLabel(options)} to v${version}?`,
      options.yes,
    );

    spinner.start(`Restoring v${version}...`);
    const restored = await api.restoreSecretVersion(result.secret.id, version);

    trackEvent("cli_command_executed", {
      command: "rollback",
      was_deleted: restored.wasDeleted,
    });

    spinner.succeed(
      restored.wasDeleted
        ? `Restored deleted secret ${key} from v${version}`
        : `Rolled back ${key} to v${version}`,
    );
  } catch (err) {
    log.error("Rollback failed", err);
    spinner.fail(parseConvexError(err).message);
    await exitWithTelemetry(1);
  }
}
