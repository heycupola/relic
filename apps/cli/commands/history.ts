import * as p from "@clack/prompts";
import { createLogger, trackEvent } from "@repo/logger";
import { getApi, type ProtectedApi, type SecretHistory } from "../lib/api";
import {
  hasActiveSession,
  NO_KEYS_HISTORY_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { decryptSecretValue, getProjectKey } from "../lib/crypto";
import { toFailure } from "../lib/failure";
import {
  buildHistoryRows,
  type HistoryRow,
  parseVersion,
  renderHistoryTable,
  toHistoryJson,
} from "../lib/history";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import { type LocationReference, resolveLocationNames } from "../lib/location";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const log = createLogger("cli");

export interface HistoryOptions {
  environment: string;
  folder?: string;
  project?: string;
  reveal?: boolean;
  version?: string;
  audit?: boolean;
  json?: boolean;
  yes?: boolean;
  grant?: string;
}

export interface RollbackOptions {
  environment: string;
  folder?: string;
  project?: string;
  to: string;
  json?: boolean;
  yes?: boolean;
}

class CommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
  }
}

const JSON_NEEDS_YES_MESSAGE =
  "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).";

async function resolveProjectId(options: { project?: string }): Promise<string> {
  const projectId = await resolveProjectIdWithConfig(options.project);
  if (!projectId) throw new CommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

/** The names to send to the server, because `--environment` and `--folder` also take an ID. */
function resolveLocation(
  api: ProtectedApi,
  projectId: string,
  options: LocationReference,
): Promise<LocationReference> {
  const { environment, folder } = options;
  return resolveLocationNames(api, projectId, { environment, folder });
}

async function ensureSession(): Promise<void> {
  if (!(await hasActiveSession())) throw new CommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
}

async function confirmOrExit(message: string, yes: boolean | undefined): Promise<void> {
  if (yes) return;

  if (!process.stdin.isTTY) {
    throw new CommandError(
      "Confirmation required. Re-run with --yes in non-interactive shells.",
      "invalid_option",
    );
  }

  const confirmed = await p.confirm({ message, initialValue: false });
  if (p.isCancel(confirmed) || !confirmed) {
    ui.out.note("Cancelled");
    await exitWithTelemetry(0);
  }
}

/** The project key as it is wrapped for this account: the owner's copy, or the share's. */
async function loadWrappedProjectKey(
  api: ProtectedApi,
  projectId: string,
  userId: string,
): Promise<string> {
  const project = await api.getProject(projectId);
  if (project.ownerId === userId) return project.encryptedProjectKey;
  const share = await api.getProjectShare(projectId);
  if (!share) throw new CommandError("You don't have access to this project's encryption key.");
  return share.encryptedProjectKey;
}

async function decryptRows(
  projectKey: CryptoKey,
  history: SecretHistory,
  rows: HistoryRow[],
): Promise<Map<number, string>> {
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

function locationLabel({ environment, folder }: LocationReference): string {
  return folder ? `${environment}/${folder}` : environment;
}

/** The version that `--version` names, or undefined without the flag. */
function parseRevealOptions(options: HistoryOptions): number | undefined {
  let version: number | undefined;
  if (options.version !== undefined) {
    if (!options.reveal) throw new CommandError("--version needs --reveal", "invalid_option");
    const parsed = parseVersion(options.version);
    if (parsed === null) {
      throw new CommandError(
        "--version must be a version number, e.g. --version 3",
        "invalid_option",
      );
    }
    version = parsed;
  }
  if (options.audit && !options.reveal) {
    throw new CommandError("--audit needs --reveal", "invalid_option");
  }
  if (options.json && options.reveal && !options.yes) {
    throw new CommandError(JSON_NEEDS_YES_MESSAGE, "invalid_option");
  }
  return version;
}

function requireVersion(rows: HistoryRow[], version: number): void {
  const versions = rows.flatMap((row) => (row.version === null ? [] : [row.version]));
  if (versions.includes(version)) return;
  const available = versions
    .sort((a, b) => a - b)
    .map((entry) => `v${entry}`)
    .join(", ");
  throw new CommandError(
    `Version ${version} not found. Available versions: ${available || "none"}`,
    "invalid_option",
  );
}

export async function history(key: string, options: HistoryOptions): Promise<void> {
  const spinner = options.json ? null : ora("Checking authentication...").start();

  try {
    const only = parseRevealOptions(options);
    await ensureSession();
    const projectId = await resolveProjectId(options);
    const api = getApi();

    if (spinner) spinner.text = "Fetching history...";
    const location = await resolveLocation(api, projectId, options);
    const result = await api.getSecretHistory({
      projectId,
      environmentName: location.environment,
      folderName: location.folder,
      key,
    });
    const rows = buildHistoryRows(result);
    if (only !== undefined) requireVersion(rows, only);
    spinner?.stop();

    let values: Map<number, string> | null = null;
    if (options.reveal) {
      const count = only === undefined ? rows.length : 1;
      await confirmOrExit(
        `Decrypt and print ${count} value${count !== 1 ? "s" : ""} of ${key} to this terminal?`,
        options.yes,
      );
      // The audited read counts a use of a grant and is recorded, so the key is opened first: a
      // missing or wrong password must not cost a use.
      const user = await api.getFullUser();
      const { encryptedPrivateKey, salt, publicKey } = user;
      if (!encryptedPrivateKey || !salt) throw new CommandError(NO_KEYS_HISTORY_MESSAGE);
      const open = (wrapped: string) =>
        getProjectKey(wrapped, { encryptedPrivateKey, salt, publicKey });
      // The history of a protected environment comes without the wrapped key.
      const wrapped =
        result.encryptedProjectKey || (await loadWrappedProjectKey(api, projectId, user.id));
      let projectKey = await open(wrapped);

      // Revealing goes through the audited mutation, which also enforces protected environments.
      const revealed = await api.revealSecretHistory({
        projectId,
        environmentName: location.environment,
        folderName: location.folder,
        key,
        authorizationId: options.grant,
        // A server without `audit` refuses the read. It must fail, not go unrecorded.
        ...(options.audit ? { audit: true } : {}),
      });
      // The key was rotated between the two requests.
      if (revealed.encryptedProjectKey !== wrapped) {
        projectKey = await open(revealed.encryptedProjectKey);
      }
      const revealedRows = buildHistoryRows(revealed);
      if (only !== undefined) requireVersion(revealedRows, only);
      values = await decryptRows(
        projectKey,
        revealed,
        only === undefined ? revealedRows : revealedRows.filter((row) => row.version === only),
      );
    }

    trackEvent("cli_command_executed", {
      command: "history",
      count: rows.length,
      revealed: !!options.reveal,
    });

    if (options.json) {
      printJson(toHistoryJson(result, rows, values, location, only));
      return;
    }

    for (const line of renderHistoryTable(rows, values, undefined, only)) {
      ui.out.line(line);
    }
    ui.out.blank();

    const folderFlag = location.folder ? ` -f ${location.folder}` : "";
    const restore = `relic rollback ${key} -e ${location.environment}${folderFlag} --to <version>`;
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
      printJsonError(toFailure(err));
    }
    await exitWithTelemetry(1);
  }
}

export async function rollback(key: string, options: RollbackOptions): Promise<void> {
  const json = !!options.json;
  const version = parseVersion(options.to);
  if (version === null) {
    const message = "--to must be a version number, e.g. --to 3";
    if (json) printJsonError("invalid_option", message);
    else ui.err.fail(message);
    return exitWithTelemetry(1);
  }
  if (json && !options.yes) {
    printJsonError("invalid_option", JSON_NEEDS_YES_MESSAGE);
    return exitWithTelemetry(1);
  }

  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  const printResult = (
    status: "restored" | "unchanged",
    projectId: string,
    location: LocationReference,
    restoredVersion: number,
    wasDeleted: boolean,
  ) =>
    printJson({
      status,
      projectId,
      environment: location.environment,
      folder: location.folder ?? null,
      key,
      version: restoredVersion,
      wasDeleted,
    });

  try {
    await ensureSession();
    const projectId = await resolveProjectId(options);
    const api = getApi();

    spinner.text = "Fetching history...";
    const location = await resolveLocation(api, projectId, options);
    const result = await api.getSecretHistory({
      projectId,
      environmentName: location.environment,
      folderName: location.folder,
      key,
    });

    if (!result.secret.isDeleted && result.secret.currentVersion === version) {
      if (json) {
        printResult("unchanged", projectId, location, version, false);
        return;
      }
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
        "invalid_option",
      );
    }
    spinner.stop();

    const action = result.secret.isDeleted ? "Restore deleted secret" : "Roll back";
    await confirmOrExit(
      `${action} ${key} in ${locationLabel(location)} to v${version}?`,
      options.yes,
    );

    spinner.start(`Restoring v${version}...`);
    const restored = await api.restoreSecretVersion(result.secret.id, version);

    trackEvent("cli_command_executed", {
      command: "rollback",
      was_deleted: restored.wasDeleted,
    });

    if (json) {
      printResult("restored", projectId, location, restored.restoredVersion, restored.wasDeleted);
      return;
    }
    spinner.succeed(
      restored.wasDeleted
        ? `Restored deleted secret ${key} from v${version}`
        : `Rolled back ${key} to v${version}`,
    );
  } catch (err) {
    log.error("Rollback failed", err);
    if (json) {
      printJsonError(toFailure(err));
    } else {
      spinner.fail(parseConvexError(err).message);
    }
    await exitWithTelemetry(1);
  }
}
