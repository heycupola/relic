import * as p from "@clack/prompts";
import {
  getPasswordFromStorage,
  getUserKeyCacheDb,
  hasPassword,
  validateSession,
} from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { getApi, type ProtectedApi } from "../lib/api";
import {
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { findConfig, type RelicConfig } from "../lib/config";
import { decryptSecretValue, encryptSecretValue } from "../lib/crypto";
import { findByIdOrName } from "../lib/location";
import { createDefaultDeps } from "../lib/push/deps";
import { executeRotation } from "../lib/rotate/execute";
import { findRotationAdapterFactory, supportedRotationProviders } from "../lib/rotate/index";
import { RotationError, type RotateOptions } from "../lib/rotate/types";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { findEnvironment } from "./rotation";
import { resolveProjectKey, resolveUserKeys } from "./run";

export interface RotateCommandOptions {
  provider: string;
  environment: string;
  folder?: string;
  project?: string;
  yes?: boolean;
  push?: boolean;
  pushTarget?: string[];
  stripeKeyName?: string;
  stripeKeyId?: string;
  stripePermissions?: string;
  stripeContext?: string;
  awsUserName?: string;
  awsRegion?: string;
  postgresRole?: string;
}

function configuredPushTargets(config: RelicConfig | undefined): string[] {
  const raw = config?.push?.targets;
  if (raw === undefined) return [];
  if (
    !Array.isArray(raw) ||
    raw.some((target) => typeof target !== "string" || target.trim().length === 0)
  ) {
    throw new RotationError("relic.toml: [push] targets must be a list of target names.", {
      code: "USAGE",
    });
  }
  return raw.map((target) => target.trim());
}

async function resolveEncryptedProjectKey(api: ProtectedApi, projectId: string): Promise<string> {
  const [project, user] = await Promise.all([api.getProject(projectId), api.getCurrentUser()]);
  if (project.isArchived) {
    throw new RotationError(`Project "${project.name}" is archived.`, { code: "USAGE" });
  }
  if (project.ownerId === user.id) return project.encryptedProjectKey;

  const share = await api.getProjectShare(projectId);
  if (!share) {
    throw new RotationError("You don't have access to this project's encryption key.", {
      code: "AUTH",
    });
  }
  return share.encryptedProjectKey;
}

/** `argv` prefix that runs this same CLI in a child process (script or standalone binary). */
function selfInvocation(): string[] {
  const entry = process.argv[1];
  if (entry && /\.[cm]?[jt]sx?$/.test(entry)) return [process.execPath, entry];
  return [process.execPath];
}

async function runPushSubprocess(
  target: string,
  args: { environment: string; folder?: string; project: string; yes?: boolean },
): Promise<number> {
  const argv = [
    ...selfInvocation(),
    "push",
    "-e",
    args.environment,
    "-t",
    target,
    "-p",
    args.project,
  ];
  if (args.folder) argv.push("-f", args.folder);
  if (args.yes) argv.push("--yes");

  const proc = Bun.spawn(argv, {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    env: process.env,
  });
  return await proc.exited;
}

export default async function rotate(key: string, options: RotateCommandOptions) {
  const spinner = ora({ text: "Checking authentication..." }).start();
  const isInteractive = !!process.stdin.isTTY && !!process.stdout.isTTY;
  const startTime = Date.now();
  let exitCode = 0;

  try {
    const factory = findRotationAdapterFactory(options.provider ?? "");
    if (!factory) {
      throw new RotationError(`Unknown provider: ${options.provider ?? ""}`, {
        code: "USAGE",
        hint: `Supported providers: ${supportedRotationProviders()}.`,
      });
    }
    if (!options.environment) {
      throw new RotationError("Environment is required. Use -e <environment>.", {
        code: "USAGE",
      });
    }
    if (!options.yes && !isInteractive) {
      throw new RotationError(
        "Refusing to rotate without confirmation in a non-interactive session.",
        { code: "USAGE", hint: "Review the change, then re-run with --yes." },
      );
    }

    const session = await validateSession();
    if (!session.isValid || session.isExpired) {
      throw new RotationError(NOT_LOGGED_IN_MESSAGE, { code: "AUTH" });
    }
    if (!(await hasPassword()) || !(await getPasswordFromStorage())) {
      throw new RotationError(NO_PASSWORD_MESSAGE, { code: "AUTH" });
    }

    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) {
      throw new RotationError(PROJECT_ID_REQUIRED_MESSAGE, { code: "USAGE" });
    }

    spinner.text = "Loading configuration...";
    const api = getApi();
    const environments = await api.getProjectEnvironments(projectId);
    const environment = findEnvironment(environments, options.environment);
    if (!environment) {
      const available = environments.map((entry) => entry.name).join(", ");
      throw new RotationError(
        `Environment "${options.environment}" not found. Available: ${available || "none"}`,
        { code: "USAGE" },
      );
    }

    spinner.text = "Resolving secret...";
    const envData = await api.getEnvironmentData(environment.id);
    let folder: (typeof envData.folders)[number] | undefined;
    if (options.folder) {
      const typed = options.folder.toLowerCase();
      folder = findByIdOrName(
        envData.folders,
        options.folder,
        (entry) => entry.name.toLowerCase() === typed,
      );
      if (!folder) {
        const available = envData.folders.map((entry) => entry.name).join(", ");
        throw new RotationError(
          `Folder "${options.folder}" not found in environment "${environment.name}". Available: ${available || "none"}`,
          { code: "USAGE" },
        );
      }
    }

    const secret = envData.secrets.find(
      (entry) => entry.key === key && entry.folderId === folder?.id,
    );
    if (!secret) {
      const location = folder ? `${environment.name}/${folder.name}` : environment.name;
      throw new RotationError(`Secret "${key}" not found in "${location}".`, { code: "USAGE" });
    }

    spinner.text = "Unlocking project key...";
    const encryptedProjectKey = await resolveEncryptedProjectKey(api, projectId);
    const userKeyDb = await getUserKeyCacheDb();
    const userKeys = await resolveUserKeys(userKeyDb, api);
    const projectKey = await resolveProjectKey(encryptedProjectKey, userKeys, userKeyDb, api);

    const config = await findConfig();
    const pushTargets = configuredPushTargets(config?.config);

    const rotateOptions: RotateOptions = {
      ...options,
      provider: factory.id,
      environment: environment.name,
      key,
    };

    const result = await executeRotation(rotateOptions, {
      deps: createDefaultDeps(),
      target: {
        projectId,
        environmentId: environment.id,
        environmentName: environment.name,
        folderId: folder?.id,
        folderName: folder?.name,
        secret: {
          id: secret.id,
          key: secret.key,
          encryptedValue: secret.encryptedValue,
          valueType: secret.valueType,
          scope: secret.scope,
          folderId: secret.folderId,
        },
      },
      configuredPushTargets: pushTargets,
      decrypt: (encryptedValue) => decryptSecretValue(projectKey, encryptedValue, secret),
      encrypt: (value) => encryptSecretValue(projectKey, value),
      storeSecret: async (input) => {
        await api.updateSecretBulk({
          environmentId: input.environmentId,
          folderId: input.folderId,
          mode: "overwrite",
          secrets: [
            {
              secretId: input.secretId,
              key: input.key,
              encryptedValue: input.encryptedValue,
              valueType: input.valueType,
              scope: input.scope,
            },
          ],
        });
      },
      confirm: async (message) => {
        const answer = await p.confirm({ message, initialValue: false });
        return !p.isCancel(answer) && answer === true;
      },
      runPush: (target) =>
        runPushSubprocess(target, {
          environment: environment.name,
          folder: folder?.name,
          project: projectId,
          yes: options.yes,
        }),
      isInteractive,
      status: (text) => {
        spinner.text = text;
        if (!spinner.isSpinning) spinner.start();
      },
      stopStatus: () => {
        if (spinner.isSpinning) spinner.stop();
      },
      out: ui.out,
      err: ui.err,
    });

    trackEvent("cli_rotate_completed", {
      provider: result.provider,
      success: result.exitCode === 0,
      revoked: result.revoked,
      stored: result.stored,
      pushed: result.pushed.length,
      push_requested: !!options.push || (options.pushTarget?.length ?? 0) > 0,
      duration_ms: Date.now() - startTime,
    });

    exitCode = result.exitCode;
  } catch (err) {
    spinner.stop();
    const message = err instanceof RotationError ? err.message : parseConvexError(err).message;
    ui.err.fail(message);
    if (err instanceof RotationError && err.hint) ui.err.detail(err.hint);
    trackEvent("cli_rotate_completed", {
      provider: options.provider,
      success: false,
      revoked: false,
      duration_ms: Date.now() - startTime,
    });
    exitCode = err instanceof RotationError && err.code === "USAGE" ? 2 : 1;
  }

  await exitWithTelemetry(exitCode);
}
