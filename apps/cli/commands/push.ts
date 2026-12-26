import { Database } from "bun:sqlite";
import * as p from "@clack/prompts";
import {
  getConfigDir,
  getPasswordFromStorage,
  getUserKeyCacheDb,
  hasPassword,
  validateSession,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { getApi } from "../lib/api";
import { resolveProjectIdWithConfig } from "../lib/cli";
import { loadProfileSecrets, type SourceLoader } from "../lib/delivery";
import { readProfile } from "../lib/profiles";
import { createDefaultDeps } from "../lib/push/deps";
import { executePush, type ReceiptRecorder, type RelicSecretsRequest } from "../lib/push/execute";
import { assertReceiptScope, writeReceipt } from "../lib/push/receipts";
import { PushError, PushExitCode, type PushOptions, PushUsageError } from "../lib/push/types";
import ora from "../lib/spinner";
import {
  isCiEnvironment,
  type PrepareSecretsResult,
  prepareSecrets,
  prepareSecretsWithApiKey,
  prepareSecretsWithServiceToken,
  type RunOptions,
  type SecretFetchOptions,
} from "./run";

const log = createLogger("cli");

function toRunOptions(options: PushOptions, fetchOptions: SecretFetchOptions): RunOptions {
  return {
    environment: options.environment,
    folder: options.folder,
    project: options.project,
    scope: fetchOptions.scopes?.length === 1 ? fetchOptions.scopes[0] : undefined,
    ...(options.grant === undefined ? {} : { grant: options.grant }),
  };
}

async function requireProjectId(options: PushOptions): Promise<string> {
  const projectId = await resolveProjectIdWithConfig(options.project);
  if (typeof projectId !== "string" || !projectId) {
    throw new PushUsageError(
      "No Relic project found.",
      "Run `relic init`, pass --project <id>, or set RELIC_PROJECT_ID.",
    );
  }
  return projectId;
}

async function requireSession() {
  const session = await validateSession();
  if (!session.isValid || session.isExpired) {
    throw new PushError("Not logged in to Relic.", PushExitCode.AuthRequired, "Run `relic login`.");
  }
  return session.session;
}

/** Keep a long confirmation prompt or a concurrent logout from switching receipt owners. */
async function beginReceipt(options: PushOptions): Promise<ReceiptRecorder> {
  const session = await requireSession();
  const projectId = await requireProjectId(options);
  const scope = { userId: (await getApi().getCurrentUser()).id, projectId };
  assertReceiptScope(scope);
  return {
    projectId,
    async record(draft) {
      if (
        !session?.sessionToken ||
        (await requireSession())?.sessionToken !== session.sessionToken
      ) {
        throw new Error("Login session changed.");
      }
      writeReceipt(getConfigDir(), scope, draft);
    },
  };
}

/** Authenticates once; every call is a separate audited export of one environment/folder. */
async function createSourceLoader(
  options: PushOptions,
  fetchOptions: SecretFetchOptions,
): Promise<SourceLoader> {
  if (process.env.RELIC_SERVICE_TOKEN) {
    return (source, selection) =>
      prepareSecretsWithServiceToken(source, { ...fetchOptions, ...selection });
  }

  const projectId = await requireProjectId(options);

  if (process.env.RELIC_API_KEY) {
    return (source, selection) =>
      prepareSecretsWithApiKey(projectId, source, { ...fetchOptions, ...selection });
  }

  await requireSession();
  if (!(await hasPassword()) || !(await getPasswordFromStorage())) {
    throw new PushError(
      "Could not unlock your Relic keys.",
      PushExitCode.AuthRequired,
      "Run `relic` to set up or re-enter your master password.",
    );
  }

  // Push exports bypass the project cache entirely, so an in-memory database is enough.
  const db = new Database(":memory:");
  const userKeyDb = await getUserKeyCacheDb();
  const api = getApi();
  return (source, selection) =>
    prepareSecrets(projectId, source, db, userKeyDb, api, { ...fetchOptions, ...selection });
}

async function loadRelicSecrets(
  options: PushOptions,
  request: RelicSecretsRequest,
): Promise<PrepareSecretsResult> {
  const fetchOptions: SecretFetchOptions = { scopes: request.scopes, push: request.push };
  const load = await createSourceLoader(options, fetchOptions);
  if (request.profile) {
    return loadProfileSecrets(request.profile, load, options.project, options.grant);
  }
  return load(toRunOptions(options, fetchOptions));
}

export default async function push(options: PushOptions) {
  const spinner = ora();
  const isInteractive = !!process.stdin.isTTY && !!process.stdout.isTTY;
  const startTime = Date.now();

  const result = await executePush(options, {
    deps: createDefaultDeps(),
    readProfile,
    loadSecrets: loadRelicSecrets,
    confirm: async (message) => {
      const answer = await p.confirm({ message, initialValue: false });
      return !p.isCancel(answer) && answer === true;
    },
    beginReceipt: () => beginReceipt(options),
    isInteractive,
    isCi: isCiEnvironment(),
    status: (text) => {
      if (!isInteractive) return;
      spinner.text = text;
      if (!spinner.isSpinning) spinner.start();
    },
    stopStatus: () => {
      if (spinner.isSpinning) spinner.stop();
    },
    out: (line = "") => console.log(line),
    err: (line = "") => console.error(line),
  });

  if (result.exitCode !== PushExitCode.Success) {
    log.error("Push failed", { target: result.target, exitCode: result.exitCode });
  }

  trackEvent("cli_push_completed", {
    target: result.target,
    success: result.exitCode === PushExitCode.Success,
    exit_code: result.exitCode,
    dry_run: !!options.dryRun,
    prune: !!options.prune,
    profile: options.profile !== undefined,
    applied: result.applied,
    added: result.plan?.add.length ?? 0,
    updated: result.plan?.update.length ?? 0,
    removed: result.plan?.remove.length ?? 0,
    duration_ms: Date.now() - startTime,
  });

  process.exit(result.exitCode);
}
