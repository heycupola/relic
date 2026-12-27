import { lstat, unlink } from "node:fs/promises";
import * as p from "@clack/prompts";
import { getPasswordFromStorage, getUserKeyCacheDb, validateSession } from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import type { SecretScope } from "../lib/types";
import { getApi, type ProtectedApi } from "../lib/api";
import { NO_PASSWORD_AVAILABLE_MESSAGE, NOT_LOGGED_IN_MESSAGE, parseConvexError } from "../lib/cli";
import { findConfig } from "../lib/config";
import { decryptSecretValue, encryptSecretValue } from "../lib/crypto";
import { type Failure, toFailure } from "../lib/failure";
import {
  applyImportPlan,
  buildImportPlan,
  type ConflictMode,
  canDeleteSource,
  decideImport,
  type ExistingSecret,
  hasUnimportedEntries,
  ImportBatchError,
  type ImportJson,
  type ImportPlan,
  renderImportPlan,
  selectWrites,
  toImportJson,
} from "../lib/import-plan";
import {
  createDefaultSourceDeps,
  type ImportFormat,
  ImportSourceError,
  readImportSource,
  resolveSourceKind,
  type SourceOptions,
  type SourceResult,
} from "../lib/import-sources";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import { findByIdOrName } from "../lib/location";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { resolveProjectKey, resolveUserKeys } from "./run";

const log = createLogger("cli");

const VALID_SCOPES = ["client", "server", "shared"];

export interface ImportOptions extends Omit<SourceOptions, "format"> {
  folder?: string;
  project?: string;
  scope?: string;
  format?: string;
  overwrite?: boolean;
  skipExisting?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  deleteSource?: boolean;
  json?: boolean;
}

class ImportAbort extends Error {
  constructor(
    message: string,
    public readonly code: JsonErrorCode = "failed",
    public readonly exitCode = 1,
  ) {
    super(message);
    this.name = "ImportAbort";
  }
}

function isInteractive(): boolean {
  return !!process.stdin.isTTY && !!process.stdout.isTTY;
}

function validateOptions(source: string | undefined, options: ImportOptions) {
  if (options.json && !options.dryRun && !options.yes) {
    throw new ImportAbort("--json needs --dry-run or --yes.", "invalid_option");
  }
  if (options.scope && !VALID_SCOPES.includes(options.scope.toLowerCase())) {
    throw new ImportAbort("--scope must be: client, server, or shared", "invalid_option");
  }
  if (options.format && !["env", "json"].includes(options.format.toLowerCase())) {
    throw new ImportAbort("--format must be: env or json", "invalid_option");
  }
  if (options.overwrite && options.skipExisting) {
    throw new ImportAbort("Use either --overwrite or --skip-existing, not both.", "invalid_option");
  }
  if (options.deleteSource && resolveSourceKind(source) !== "file") {
    throw new ImportAbort(
      "--delete-source only works when importing from a file.",
      "invalid_option",
    );
  }
}

async function resolveProjectId(options: ImportOptions): Promise<string> {
  if (options.project) return options.project;
  if (process.env.RELIC_PROJECT_ID) return process.env.RELIC_PROJECT_ID;
  const configResult = await findConfig();
  if (configResult) return configResult.config.project_id;
  throw new ImportAbort(
    "No project selected. Run `relic init`, pass --project <id>, or set RELIC_PROJECT_ID.",
    "no_config",
  );
}

async function resolveEncryptedProjectKey(api: ProtectedApi, projectId: string) {
  const [project, user] = await Promise.all([api.getProject(projectId), api.getCurrentUser()]);
  if (project.isArchived) {
    throw new ImportAbort(`Project "${project.name}" is archived.`, "project_inaccessible");
  }
  if (project.ownerId === user.id) {
    return { project, encryptedProjectKey: project.encryptedProjectKey };
  }
  const share = await api.getProjectShare(projectId);
  if (!share) {
    throw new ImportAbort("You don't have access to this project's encryption key.");
  }
  return { project, encryptedProjectKey: share.encryptedProjectKey };
}

interface ImportTarget {
  projectName: string;
  environmentId: string;
  environmentName: string;
  folderId?: string;
  folderName?: string;
  projectKey: CryptoKey;
  existing: ExistingSecret[];
}

async function loadTarget(
  api: ProtectedApi,
  projectId: string,
  options: ImportOptions,
): Promise<ImportTarget> {
  const { project, encryptedProjectKey } = await resolveEncryptedProjectKey(api, projectId);

  const environments = await api.getProjectEnvironments(projectId);
  const environment = findByIdOrName(
    environments,
    options.environment,
    (e) => e.name === options.environment,
  );
  if (!environment) {
    const available = environments.map((e) => e.name).join(", ") || "none";
    throw new ImportAbort(
      `Environment "${options.environment}" not found in "${project.name}". Available: ${available}`,
      "environment_not_found",
    );
  }

  const envData = await api.getEnvironmentData(environment.id);
  const folder = options.folder
    ? findByIdOrName(envData.folders, options.folder, (f) => f.name === options.folder)
    : undefined;
  if (options.folder && !folder) {
    const available = envData.folders.map((f) => f.name).join(", ") || "none";
    throw new ImportAbort(
      `Folder "${options.folder}" not found in "${environment.name}". Create it in the TUI first. Available: ${available}`,
      "folder_not_found",
    );
  }

  const userKeyDb = await getUserKeyCacheDb();
  const userKeys = await resolveUserKeys(userKeyDb, api);
  const projectKey = await resolveProjectKey(encryptedProjectKey, userKeys, userKeyDb, api);

  const secrets = envData.secrets.filter((s) => (folder ? s.folderId === folder.id : !s.folderId));
  const existing = await Promise.all(
    secrets.map(async (s): Promise<ExistingSecret> => {
      let value: string | undefined;
      try {
        value = await decryptSecretValue(projectKey, s.encryptedValue, s);
      } catch {
        value = undefined;
      }
      return { id: s.id, key: s.key, scope: s.scope, valueType: s.valueType, value };
    }),
  );

  return {
    projectName: project.name,
    environmentId: environment.id,
    environmentName: environment.name,
    folderId: folder?.id,
    folderName: folder?.name,
    projectKey,
    existing,
  };
}

function printPlan(
  source: SourceResult,
  target: ImportTarget,
  plan: ImportPlan,
  mode?: ConflictMode,
) {
  const destination = [target.projectName, target.environmentName, target.folderName]
    .filter(Boolean)
    .join(" / ");

  renderImportPlan(plan, { source: source.label, destination, mode });
  for (const warning of source.warnings) ui.out.warn(warning);
}

async function promptConflictMode(conflicts: number): Promise<ConflictMode> {
  const choice = await p.select({
    message: `${ui.plural(conflicts, "secret")} already exist with different values`,
    options: [
      { value: "overwrite", label: "Overwrite them with the imported values" },
      { value: "skip", label: "Keep the current values, import only new secrets" },
      { value: "cancel", label: "Cancel" },
    ],
  });
  if (p.isCancel(choice) || choice === "cancel") {
    throw new ImportAbort("Cancelled. Nothing was imported.", "failed", 0);
  }
  return choice as ConflictMode;
}

async function promptConfirm(message: string): Promise<boolean> {
  const confirmed = await p.confirm({ message });
  return !p.isCancel(confirmed) && confirmed === true;
}

interface SourceDeletion {
  deleted: boolean;
  /** Why the file was kept, when the plan doesn't show it. */
  warning?: string;
}

/**
 * Deletes the source for `--delete-source`, or says why it stays. The secrets are stored by now,
 * so a file that cannot be deleted is not a failed import.
 */
async function deleteSource(
  source: SourceResult,
  plan: ImportPlan,
  mode: ConflictMode,
  options: ImportOptions,
): Promise<SourceDeletion> {
  if (!options.deleteSource || !source.filePath) return { deleted: false };

  const json = !!options.json;
  const keep = (warning: string): SourceDeletion => {
    if (!json) ui.out.warn(warning);
    return { deleted: false, warning };
  };

  if (!canDeleteSource(plan, mode)) {
    if (!json && hasUnimportedEntries(plan, mode)) {
      ui.out.warn(`Kept "${source.label}" because some entries were not imported`);
    }
    return { deleted: false };
  }

  const stats = await lstat(source.filePath).catch(() => null);
  if (!stats) return keep(`Could not delete "${source.label}"`);
  if (stats.isSymbolicLink()) {
    return keep(
      `Kept "${source.label}" because it is a symbolic link. The file it points to still holds the values.`,
    );
  }

  const confirmed =
    !json && isInteractive()
      ? await promptConfirm(`Delete ${source.label}?`)
      : options.yes === true;
  if (!confirmed) {
    if (!json) ui.out.note(`Kept "${source.label}"`);
    return { deleted: false };
  }

  try {
    await unlink(source.filePath);
  } catch {
    return keep(`Could not delete "${source.label}"`);
  }
  if (!json) ui.out.ok(`Deleted "${source.label}"`);
  return { deleted: true };
}

function printNextSteps(source: SourceResult, target: ImportTarget, options: ImportOptions) {
  const runCommand = `relic run -e ${target.environmentName}${target.folderName ? ` -f ${target.folderName}` : ""} -- <command>`;
  ui.out.blank();
  if (source.kind === "file" && source.format === "env" && !options.deleteSource) {
    ui.out.hint(`Delete ${source.label} so plaintext secrets don't stay on disk`);
  }
  ui.out.hint(`Load secrets from Relic instead with \`${runCommand}\``);
}

async function runImport(source: string | undefined, options: ImportOptions, startTime: number) {
  validateOptions(source, options);
  const defaultScope = options.scope?.toLowerCase() as SecretScope | undefined;
  const format = options.format?.toLowerCase() as ImportFormat | undefined;

  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  const api = getApi();
  let sourceResult: SourceResult;
  let target: ImportTarget;
  let projectId: string;

  try {
    const sessionValidation = await validateSession();
    if (!sessionValidation.isValid || sessionValidation.isExpired) {
      throw new ImportAbort(NOT_LOGGED_IN_MESSAGE);
    }
    if (!(await getPasswordFromStorage())) {
      throw new ImportAbort(NO_PASSWORD_AVAILABLE_MESSAGE);
    }

    projectId = await resolveProjectId(options);

    spinner.text = "Reading source...";
    sourceResult = await readImportSource(
      source,
      { ...options, format },
      createDefaultSourceDeps({ childStdin: json ? "ignore" : "inherit" }),
    );

    spinner.text = "Loading target environment...";
    target = await loadTarget(api, projectId, options);
  } finally {
    spinner.stop();
  }

  const plan = buildImportPlan(sourceResult, target.existing, defaultScope);
  const explicitMode = options.overwrite ? "overwrite" : options.skipExisting ? "skip" : undefined;
  const printResult = (
    status: ImportJson["status"],
    { deleted, warning }: SourceDeletion = { deleted: false },
  ) =>
    printJson(
      toImportJson(plan, {
        status,
        projectId,
        environment: target.environmentName,
        folder: target.folderName ?? null,
        mode: explicitMode,
        warnings: warning ? [...sourceResult.warnings, warning] : sourceResult.warnings,
        sourceDeleted: options.deleteSource ? deleted : undefined,
      }),
    );
  if (!json) printPlan(sourceResult, target, plan, explicitMode);

  if (options.dryRun) {
    if (json) printResult("planned");
    else ui.out.note("Dry run. Nothing was imported.");
    trackEvent("cli_import_completed", {
      source: sourceResult.kind,
      dry_run: true,
      new_count: plan.create.length,
      conflict_count: plan.overwrite.length,
      duration_ms: Date.now() - startTime,
    });
    return;
  }

  let mode: ConflictMode;
  const decision = decideImport(plan, { ...options, interactive: !json && isInteractive() });
  switch (decision.action) {
    case "error":
      throw new ImportAbort(decision.message, "invalid_option");
    case "nothing": {
      if (!json) ui.out.note("Nothing to import");
      const deletion = await deleteSource(sourceResult, plan, explicitMode ?? "skip", options);
      if (json) printResult("imported", deletion);
      return;
    }
    case "prompt-conflicts":
      mode = await promptConflictMode(plan.overwrite.length);
      break;
    case "prompt-confirm": {
      const writes = selectWrites(plan, "skip").length;
      const where = target.folderName
        ? `${target.environmentName}/${target.folderName}`
        : target.environmentName;
      if (!(await promptConfirm(`Import ${ui.plural(writes, "secret")} into ${where}?`))) {
        throw new ImportAbort("Cancelled. Nothing was imported.", "failed", 0);
      }
      mode = "skip";
      break;
    }
    default:
      mode = decision.mode;
  }

  const writes = selectWrites(plan, mode);
  const uploadSpinner = ora({
    text: `Encrypting and uploading ${ui.plural(writes.length, "secret")}...`,
    isSilent: json,
  }).start();
  const result = await applyImportPlan(writes, {
    environmentId: target.environmentId,
    folderId: target.folderId,
    encrypt: (value) => encryptSecretValue(target.projectKey, value),
    updateSecretBulk: (args) => api.updateSecretBulk(args),
    onProgress: (written, total) => {
      uploadSpinner.text = `Encrypting and uploading secrets... ${written}/${total}`;
    },
  }).catch((err) => {
    uploadSpinner.stop();
    throw err;
  });

  const kept = mode === "skip" ? plan.overwrite.length : 0;
  const summary = [
    `${result.created} new`,
    `${result.updated} updated`,
    kept > 0 ? `${kept} kept` : null,
    plan.unchanged.length > 0 ? `${plan.unchanged.length} unchanged` : null,
  ]
    .filter(Boolean)
    .join(", ");
  if (!json) uploadSpinner.succeed(`Imported ${ui.plural(writes.length, "secret")} (${summary})`);

  trackEvent("cli_import_completed", {
    source: sourceResult.kind,
    success: true,
    mode,
    created_count: result.created,
    updated_count: result.updated,
    unchanged_count: plan.unchanged.length,
    skipped_count: plan.skipped.length + kept,
    invalid_count: plan.invalid.length,
    duration_ms: Date.now() - startTime,
  });

  const deletion = await deleteSource(sourceResult, plan, mode, options);
  if (json) {
    printResult("imported", deletion);
    return;
  }
  printNextSteps(sourceResult, target, options);
}

function batchErrorMessage(err: ImportBatchError): string {
  return `${err.message}: ${parseConvexError(err.cause).message}`;
}

function toImportFailure(err: unknown): Failure {
  if (!(err instanceof ImportBatchError)) return toFailure(err);
  const message = batchErrorMessage(err);
  return err.written > 0 ? { code: "failed", message } : { ...toFailure(err.cause), message };
}

export default async function importSecrets(source: string | undefined, options: ImportOptions) {
  const startTime = Date.now();
  trackEvent("cli_import_started", {
    source: resolveSourceKind(source),
    has_folder: !!options.folder,
    has_scope: !!options.scope,
    dry_run: !!options.dryRun,
  });

  try {
    await runImport(source, options, startTime);
  } catch (err) {
    const failure = options.json ? toImportFailure(err) : null;
    if (failure) printJsonError(failure);

    if (err instanceof ImportAbort) {
      if (err.message && !failure) {
        ui.err[err.exitCode === 0 ? "note" : "fail"](err.message);
      }
      if (err.exitCode !== 0) {
        trackEvent("cli_import_completed", { success: false, duration_ms: Date.now() - startTime });
      }
      await exitWithTelemetry(err.exitCode);
    }

    log.error("Import failed", err);
    trackEvent("cli_import_completed", { success: false, duration_ms: Date.now() - startTime });

    const message =
      err instanceof ImportSourceError
        ? err.message
        : err instanceof ImportBatchError
          ? batchErrorMessage(err)
          : parseConvexError(err).message;
    if (!failure) ui.err.fail(message);
    await exitWithTelemetry(1);
  }
}
