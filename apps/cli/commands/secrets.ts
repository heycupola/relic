import * as p from "@clack/prompts";
import {
  detectType,
  isValidKey,
  MAX_KEY_LENGTH,
  MAX_VALUE_LENGTH,
  type SecretValueType,
} from "@repo/bulk-import";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import pc from "picocolors";
import {
  type Environment,
  type EnvironmentData,
  type Folder,
  type FullUser,
  getApi,
  MissingSelectedSecretsError,
  type Project,
  type ProtectedApi,
  type Secret,
} from "../lib/api";
import {
  getErrorMessage,
  hasActiveSession,
  isAuthError,
  NO_KEYS_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
  PROJECT_ID_REQUIRED_MESSAGE,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import {
  decryptSecretValue,
  encryptSecretValue,
  getProjectKey,
  ProjectKeyError,
} from "../lib/crypto";
import { type Failure, sharedFailure, toJsonFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import { findByIdOrName } from "../lib/location";
import { type Profile, projectProfile, readProfile } from "../lib/profiles";
import ora from "../lib/spinner";
import { stdinChunks } from "../lib/stdin";
import { exitWithTelemetry } from "../lib/telemetry";
import type { SecretScope } from "../lib/types";
import * as ui from "../lib/ui";

const SCOPES: SecretScope[] = ["client", "server", "shared"];
const VALUE_TYPES: SecretValueType[] = ["string", "number", "boolean"];

export interface SecretsOptions {
  environment: string;
  folder?: string;
  scope?: string;
  project?: string;
  profile?: string;
  json?: boolean;
  details?: boolean;
}

/** What `--details` adds to an entry. */
export interface SecretDetails {
  id: string;
  valueType: Secret["valueType"];
  valueChangedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  updatedByEmail: string | null;
  rotateEveryDays: number | null;
}

export interface SecretNameEntry extends Partial<SecretDetails> {
  name: string;
  scope: SecretScope;
  folder: string | null;
  /** Source key name when listed through a profile; `name` is then the output name. */
  source?: string;
}

export interface SecretNamesResult {
  projectId: string;
  environment: string;
  profile?: string;
  folder: string | null;
  folders: string[];
  secrets: SecretNameEntry[];
}

export class SecretNamesError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode,
  ) {
    super(message);
  }
}

type SecretNamesApi = Pick<
  ProtectedApi,
  "getProjectEnvironments" | "getEnvironmentData" | "listSecretEditors"
>;

function isoTime(ms: number | undefined): string | null {
  return ms === undefined ? null : new Date(ms).toISOString();
}

/** The emails of the people who last changed the secrets, by user ID. */
async function loadEditorEmails(
  api: SecretNamesApi,
  environmentId: string,
): Promise<Map<string, string | null>> {
  try {
    const editors = await api.listSecretEditors(environmentId);
    return new Map(editors.map((editor) => [editor.userId, editor.email]));
  } catch (err) {
    if (sharedFailure(err)) throw err;
    // An older server doesn't have the query. The listing is still useful without emails.
    return new Map();
  }
}

function secretDetails(secret: Secret, emails: Map<string, string | null>): SecretDetails {
  return {
    id: secret.id,
    valueType: secret.valueType,
    valueChangedAt: isoTime(secret.valueChangedAt),
    updatedAt: isoTime(secret.updatedAt),
    updatedBy: secret.updatedBy ?? null,
    updatedByEmail: secret.updatedBy ? (emails.get(secret.updatedBy) ?? null) : null,
    rotateEveryDays: secret.rotateEveryDays ?? null,
  };
}

export async function listSecretNames(
  api: SecretNamesApi,
  projectId: string,
  options: { environment: string; folder?: string; scope?: SecretScope; details?: boolean },
): Promise<SecretNamesResult> {
  const environments = await api.getProjectEnvironments(projectId);
  const env = findByIdOrName(
    environments,
    options.environment,
    (e) => e.name.toLowerCase() === options.environment.toLowerCase(),
  );
  if (!env) {
    const available = environments.map((e) => e.name).join(", ");
    throw new SecretNamesError(
      `Environment "${options.environment}" not found. Available: ${available || "none"}`,
      "environment_not_found",
    );
  }

  const [data, emails] = await Promise.all([
    api.getEnvironmentData(env.id),
    options.details ? loadEditorEmails(api, env.id) : null,
  ]);
  const folderNames = new Map(data.folders.map((f) => [f.id, f.name]));

  let secrets = data.secrets;
  let folderName: string | null = null;
  if (options.folder) {
    const target = findByIdOrName(
      data.folders,
      options.folder,
      (f) => f.name.toLowerCase() === options.folder!.toLowerCase(),
    );
    if (!target) {
      const available = data.folders.map((f) => f.name).join(", ");
      throw new SecretNamesError(
        `Folder "${options.folder}" not found. Available: ${available || "none"}`,
        "folder_not_found",
      );
    }
    folderName = target.name;
    secrets = secrets.filter((s) => s.folderId === target.id);
  }
  if (options.scope) {
    secrets = secrets.filter((s) => s.scope === options.scope);
  }

  return {
    projectId,
    environment: env.name,
    folder: folderName,
    folders: data.folders.map((f) => f.name),
    secrets: secrets
      .map((s) => ({
        name: s.key,
        scope: s.scope,
        folder: s.folderId ? (folderNames.get(s.folderId) ?? null) : null,
        ...(emails ? secretDetails(s, emails) : {}),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

type ProfileNamesApi = Pick<ProtectedApi, "getProjectEnvironments" | "listSecretNames">;

/** Lists only a profile's outputs from names-only reads, one per source folder. */
export async function listProfileSecretNames(
  api: ProfileNamesApi,
  projectId: string,
  options: { environment: string; profile: Profile },
): Promise<SecretNamesResult> {
  const environments = await api.getProjectEnvironments(projectId);
  const env = findByIdOrName(
    environments,
    options.environment,
    (e) => e.name.toLowerCase() === options.environment.toLowerCase(),
  );
  if (!env) {
    const available = environments.map((e) => e.name).join(", ");
    throw new SecretNamesError(
      `Environment "${options.environment}" not found. Available: ${available || "none"}`,
      "environment_not_found",
    );
  }

  const projected = await projectProfile(options.profile, async (folder) => {
    const result = await api.listSecretNames({
      projectId,
      environmentName: env.name,
      folderName: folder,
    });
    return new Map(
      result.secrets.map((secret) => [
        secret.key,
        { scope: secret.scope, folder: folder ?? null, source: secret.key },
      ]),
    );
  });

  const folders = new Set<string>();
  for (const binding of options.profile.bindings) {
    if (binding.folder !== undefined) folders.add(binding.folder);
  }

  return {
    projectId,
    environment: env.name,
    profile: options.profile.name,
    folder: null,
    folders: [...folders].sort(),
    secrets: Object.entries(projected)
      .map(([name, entry]) => ({ name, ...entry }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** The names in a table, then one line that counts them and says where they are. */
export function renderSecretNames(result: SecretNamesResult, to: ui.Printer = ui.out): void {
  const location = result.folder ? `${result.environment}/${result.folder}` : result.environment;
  if (result.secrets.length === 0) {
    const profile = result.profile ? `, profile "${result.profile}"` : "";
    to.note(`No secrets in "${location}"${profile}`);
    return;
  }
  const where = result.profile ? `${location}, profile ${result.profile}` : location;

  // A listing of one folder does not repeat the folder on every row.
  const folderOf = (secret: SecretNameEntry) => (result.folder ? null : secret.folder);
  const columns: ui.Column[] = [{ header: "NAME" }, { header: "SCOPE", style: pc.dim }];
  if (result.profile) columns.push({ header: "SOURCE", style: pc.dim });
  else if (result.secrets.some(folderOf)) columns.push({ header: "FOLDER", style: pc.dim });

  to.table(
    columns,
    result.secrets.map((secret) => [
      secret.name,
      secret.scope,
      [folderOf(secret), secret.source].filter(Boolean).join("/"),
    ]),
  );
  to.blank();
  to.hint(`${ui.plural(result.secrets.length, "secret")} in ${where}`);
}

export default async function secrets(options: SecretsOptions) {
  const json = !!options.json;
  const spinner = json ? null : ora("Connecting...").start();

  const failWith = async (failure: Failure): Promise<never> => {
    if (json) {
      printJsonError(failure);
    } else {
      spinner?.stop();
      ui.err.fail(failure.message);
    }
    return exitWithTelemetry(1);
  };
  const fail = (code: JsonErrorCode, message: string) => failWith({ code, message });

  const scope = options.scope?.toLowerCase() as SecretScope | undefined;
  if (scope && !SCOPES.includes(scope)) {
    await fail("invalid_option", "--scope must be: client, server, or shared");
  }

  if (options.details && !json) {
    await fail("invalid_option", "--details needs --json");
  }
  if (options.details && options.profile !== undefined) {
    await fail("invalid_option", "--details cannot be used with --profile");
  }

  const profile =
    options.profile === undefined
      ? undefined
      : await readProfile({
          profile: options.profile,
          environment: options.environment,
          folder: options.folder,
          scope,
          project: options.project,
        }).catch((err: unknown) =>
          fail("invalid_option", getErrorMessage(err, "Invalid profile configuration")),
        );

  try {
    if (!(await hasActiveSession())) {
      await fail("not_logged_in", NOT_LOGGED_IN_MESSAGE);
    }

    const projectId = await resolveProjectIdWithConfig(options.project);
    if (!projectId) {
      return fail("no_config", PROJECT_ID_REQUIRED_MESSAGE);
    }

    if (spinner) spinner.text = "Fetching secret names...";
    const result = profile
      ? await listProfileSecretNames(getApi(), projectId, {
          environment: profile.environment,
          profile,
        })
      : await listSecretNames(getApi(), projectId, {
          environment: options.environment,
          folder: options.folder,
          scope,
          details: options.details,
        });

    trackEvent("cli_command_executed", {
      command: "secrets",
      count: result.secrets.length,
      json,
      profile: !!profile,
    });
    spinner?.stop();

    if (json) {
      printJson(result);
    } else {
      renderSecretNames(result);
    }
  } catch (err) {
    const own = toSecretNamesFailure(err);
    return failWith(json ? toJsonFailure(err, own) : own);
  }
}

function toSecretNamesFailure(err: unknown): Failure {
  if (err instanceof SecretNamesError) return { code: err.code, message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };
  // A server error's own text is its data as JSON, so the sentence inside it is read out.
  const message = err instanceof Error ? parseConvexError(err).message : null;
  return { code: "failed", message: message ?? "Failed to fetch secret names" };
}

export interface SecretsTerminal {
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  readStdin(maxBytes: number): Promise<string>;
  /** Hidden input for a value; undefined when the user cancels. */
  promptSecret(message: string): Promise<string | undefined>;
  confirm(message: string): Promise<boolean>;
  /** Writes a decrypted value to stdout, adding a newline only for a terminal. */
  writeValue(value: string): void;
}

export interface SecretsDeps {
  api(): ProtectedApi;
  hasSession(): Promise<boolean>;
  resolveProjectId(project?: string): Promise<string | null>;
  unlockProjectKey(encryptedProjectKey: string, user: FullUser): Promise<CryptoKey>;
  terminal: SecretsTerminal;
  exit(code: number): Promise<never>;
}

export class SecretsCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
    this.name = "SecretsCommandError";
  }
}

interface SecretOptions {
  environment: string;
  folder?: string;
  project?: string;
  scope?: string;
  json?: boolean;
}

export interface SecretsSetOptions extends SecretOptions {
  createOnly?: boolean;
  type?: string;
}

export interface SecretsGetOptions extends SecretOptions {
  grant?: string;
  audit?: boolean;
  yes?: boolean;
}

export interface SecretsDeleteOptions extends SecretOptions {
  yes?: boolean;
}

export type SecretsScopeOptions = Omit<SecretOptions, "scope">;

export interface SecretsTarget {
  environment: Environment;
  folder?: Folder;
  data: EnvironmentData;
  location: string;
}

interface ProjectContext {
  project: Project;
  user: FullUser;
  encryptedProjectKey: string;
}

export function parseScope(scope?: string): SecretScope | undefined {
  if (scope === undefined) return undefined;
  const normalized = scope.toLowerCase() as SecretScope;
  if (!SCOPES.includes(normalized)) {
    throw new SecretsCommandError("--scope must be: client, server, or shared", "invalid_option");
  }
  return normalized;
}

function parseValueType(type?: string): SecretValueType | undefined {
  if (type === undefined) return undefined;
  const valueType = VALUE_TYPES.find((candidate) => candidate === type);
  if (!valueType) {
    throw new SecretsCommandError("--type must be: string, number, or boolean", "invalid_option");
  }
  return valueType;
}

function parseNewScope(scope: string): SecretScope {
  const wanted = scope.toLowerCase();
  const parsed = SCOPES.find((candidate) => candidate === wanted);
  if (!parsed) {
    throw new SecretsCommandError("Scope must be: client, server, or shared", "invalid_option");
  }
  return parsed;
}

export async function requireSession(deps: SecretsDeps): Promise<void> {
  if (!(await deps.hasSession())) {
    throw new SecretsCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

export async function requireProjectId(deps: SecretsDeps, project?: string): Promise<string> {
  const projectId = await deps.resolveProjectId(project);
  if (!projectId) throw new SecretsCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  return projectId;
}

export async function resolveTarget(
  api: ProtectedApi,
  projectId: string,
  options: { environment: string; folder?: string },
): Promise<SecretsTarget> {
  const environments = await api.getProjectEnvironments(projectId);
  const environment = findByIdOrName(
    environments,
    options.environment,
    (candidate) => candidate.name.toLowerCase() === options.environment.toLowerCase(),
  );
  if (!environment) {
    const available = environments.map((candidate) => candidate.name).join(", ");
    throw new SecretsCommandError(
      `Environment "${options.environment}" not found. Available: ${available || "none"}`,
      "environment_not_found",
    );
  }

  const data = await api.getEnvironmentData(environment.id);
  let folder: Folder | undefined;
  if (options.folder) {
    const requested = options.folder.toLowerCase();
    folder = findByIdOrName(
      data.folders,
      options.folder,
      (candidate) => candidate.name.toLowerCase() === requested,
    );
    if (!folder) {
      const available = data.folders.map((candidate) => candidate.name).join(", ");
      throw new SecretsCommandError(
        `Folder "${options.folder}" not found. Available: ${available || "none"}`,
        "folder_not_found",
      );
    }
  }

  return {
    environment,
    folder,
    data,
    location: folder ? `${environment.name}/${folder.name}` : environment.name,
  };
}

function findSecret(target: SecretsTarget, key: string, scope?: SecretScope): Secret {
  const folderId = target.folder?.id;
  const secret = target.data.secrets.find(
    (candidate) =>
      candidate.key === key &&
      (folderId === undefined
        ? candidate.folderId === undefined
        : candidate.folderId === folderId) &&
      (scope === undefined || candidate.scope === scope),
  );
  if (!secret) {
    const scopeNote = scope ? ` with scope ${scope}` : "";
    // `KEY=value` in the place of the key would repeat the value.
    const name = isValidKey(key) ? `Secret "${key}"` : "Secret";
    throw new SecretsCommandError(
      `${name} not found in ${target.location}${scopeNote}.`,
      "secret_not_found",
    );
  }
  return secret;
}

async function resolveProjectContext(
  api: ProtectedApi,
  projectId: string,
): Promise<ProjectContext> {
  const [project, user] = await Promise.all([api.getProject(projectId), api.getFullUser()]);
  if (project.isArchived) {
    throw new SecretsCommandError(`Project "${project.name}" is archived.`, "project_inaccessible");
  }
  if (project.ownerId === user.id) {
    return { project, user, encryptedProjectKey: project.encryptedProjectKey };
  }
  const share = await api.getProjectShare(projectId);
  if (!share) {
    throw new SecretsCommandError("You don't have access to this project's encryption key.");
  }
  return { project, user, encryptedProjectKey: share.encryptedProjectKey };
}

type EncryptedValue = Pick<
  Secret,
  "key" | "encryptedValue" | "scope" | "valueType" | "environmentId" | "folderId"
>;

/** Reads one secret through the server call that checks the access grant and records the read. */
async function readGrantedSecret(
  api: ProtectedApi,
  args: { projectId: string; target: SecretsTarget; secret: Secret; grant?: string },
): Promise<{ row: EncryptedValue; encryptedProjectKey: string }> {
  const { projectId, target, secret, grant } = args;
  const notFound = () =>
    new SecretsCommandError(
      `Secret "${secret.key}" not found in ${target.location}.`,
      "secret_not_found",
    );

  const result = await api
    .exportSecrets({
      projectId,
      environmentId: target.environment.id,
      folderId: target.folder?.id,
      keys: [secret.key],
      reader: "inspect",
      ...(grant === undefined ? {} : { authorizationId: grant }),
    })
    .catch((err: unknown) => {
      throw err instanceof MissingSelectedSecretsError ? notFound() : err;
    });
  const found = result.secrets.find((candidate) => candidate.id === secret.id);
  if (!found) throw notFound();
  // These rows carry no location, and a value that is bound to one is checked against it.
  const row = { ...found, environmentId: target.environment.id, folderId: target.folder?.id };
  return { row, encryptedProjectKey: result.encryptedProjectKey };
}

function resolveValueType(value: string, existing?: SecretValueType): SecretValueType {
  if (!existing || existing === "string") return "string";
  return detectType(value) === existing ? existing : "string";
}

function validateSecretValue(value: string): void {
  if (value.length === 0) {
    throw new SecretsCommandError("Secret value cannot be empty.", "invalid_option");
  }
  if (value.length > MAX_VALUE_LENGTH) {
    throw new SecretsCommandError(
      `Secret value must be at most ${MAX_VALUE_LENGTH} characters.`,
      "invalid_option",
    );
  }
}

function requireValueOfType(value: string, type: SecretValueType): void {
  if (type !== "string" && detectType(value) !== type) {
    throw new SecretsCommandError(`The value is not a ${type}.`, "invalid_option");
  }
}

async function readStdinValue(maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stdinChunks()) {
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    total += bytes.byteLength;
    if (total > maxBytes) {
      throw new SecretsCommandError(`Input exceeds ${maxBytes} bytes.`, "invalid_option");
    }
    chunks.push(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new SecretsCommandError("Input is not valid UTF-8.", "invalid_option");
  }
}

async function readSecretValue(
  key: string,
  location: string,
  terminal: SecretsTerminal,
): Promise<string | undefined> {
  if (terminal.stdinIsTTY) {
    return await terminal.promptSecret(`Value for ${key} (${location})`);
  }
  const input = await terminal.readStdin(MAX_VALUE_LENGTH * 4 + 2);
  return input.replace(/\r?\n$/, "");
}

async function defaultUnlockProjectKey(
  encryptedProjectKey: string,
  user: FullUser,
): Promise<CryptoKey> {
  const { encryptedPrivateKey, salt, publicKey } = user;
  if (!encryptedPrivateKey || !salt) throw new SecretsCommandError(NO_KEYS_MESSAGE);
  return await getProjectKey(encryptedProjectKey, { encryptedPrivateKey, salt, publicKey });
}

function createTerminal(): SecretsTerminal {
  const output = process.stderr;
  return {
    get stdinIsTTY() {
      return !!process.stdin.isTTY;
    },
    get stdoutIsTTY() {
      return !!process.stdout.isTTY;
    },
    readStdin: readStdinValue,
    promptSecret: async (message) => {
      const value = await p.password({ message, output });
      return p.isCancel(value) ? undefined : value;
    },
    confirm: async (message) => {
      const value = await p.confirm({ message, initialValue: false, output });
      return !p.isCancel(value) && value === true;
    },
    writeValue: (value) => {
      process.stdout.write(process.stdout.isTTY ? `${value}\n` : value);
    },
  };
}

export function createSecretsDeps(): SecretsDeps {
  return {
    api: getApi,
    hasSession: hasActiveSession,
    resolveProjectId: resolveProjectIdWithConfig,
    unlockProjectKey: defaultUnlockProjectKey,
    terminal: createTerminal(),
    exit: exitWithTelemetry,
  };
}

export function toSecretsFailure(err: unknown): { code: JsonErrorCode; message: string } {
  if (err instanceof SecretsCommandError) return { code: err.code, message: err.message };
  if (err instanceof ProjectKeyError) return { code: "failed", message: err.message };
  if (isAuthError(err)) return { code: "not_logged_in", message: NOT_LOGGED_IN_MESSAGE };

  const parsed = parseConvexError(err);
  switch (parsed.code) {
    case "ENVIRONMENT_NOT_FOUND":
      return { code: "environment_not_found", message: parsed.message };
    case "FOLDER_NOT_FOUND":
      return { code: "folder_not_found", message: parsed.message };
    case "SECRET_NOT_FOUND":
      return { code: "secret_not_found", message: parsed.message };
    case "RESOURCE_ALREADY_EXISTS":
      return { code: "secret_exists", message: parsed.message };
    default:
      return { code: "failed", message: parsed.message };
  }
}

export async function secretsSet(
  key: string,
  options: SecretsSetOptions,
  deps: SecretsDeps = createSecretsDeps(),
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    if (!isValidKey(key)) {
      throw new SecretsCommandError(
        `Invalid key: must contain only letters, numbers, and underscores (1-${MAX_KEY_LENGTH} chars)`,
        "invalid_option",
      );
    }
    const scope = parseScope(options.scope);
    const type = parseValueType(options.type);
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Loading environment...";
    const target = await resolveTarget(api, projectId, options);
    const folderId = target.folder?.id;
    const existing = target.data.secrets.find(
      (secret) =>
        secret.key === key &&
        (folderId === undefined ? secret.folderId === undefined : secret.folderId === folderId),
    );

    if (existing && options.createOnly) {
      throw new SecretsCommandError(
        `Secret "${key}" already exists in ${target.location}.`,
        "secret_exists",
      );
    }

    spinner.text = "Unlocking project key...";
    const context = await resolveProjectContext(api, projectId);
    const projectKey = await deps.unlockProjectKey(context.encryptedProjectKey, context.user);
    spinner.stop();

    const value = await readSecretValue(key, target.location, deps.terminal);
    if (value === undefined) {
      ui.err.note("Cancelled");
      return;
    }
    validateSecretValue(value);
    if (type) requireValueOfType(value, type);

    spinner.start("Encrypting...");
    const encryptedValue = await encryptSecretValue(projectKey, value);
    const resolvedScope = scope ?? existing?.scope ?? "shared";
    const valueType = type ?? resolveValueType(value, existing?.valueType);

    if (existing) {
      await api.updateSecret({
        secretId: existing.id,
        key: existing.key,
        encryptedValue,
        valueType,
        scope: resolvedScope,
        expectedKeyVersion: context.project.keyVersion,
      });
    } else {
      await api.createSecret({
        environmentId: target.environment.id,
        folderId,
        key,
        encryptedValue,
        valueType,
        scope: resolvedScope,
        expectedKeyVersion: context.project.keyVersion,
      });
    }

    trackEvent("cli_command_executed", {
      command: "secrets",
      action: "set",
      created: !existing,
      json,
    });
    if (json) {
      spinner.stop();
      printJson({
        status: existing ? "updated" : "created",
        projectId,
        environment: target.environment.name,
        folder: target.folder?.name ?? null,
        key,
        scope: resolvedScope,
        valueType,
      });
      return;
    }
    spinner.succeed(`${existing ? "Updated" : "Created"} ${key} in "${target.location}"`);
  } catch (err) {
    const failure = toSecretsFailure(err);
    if (json) {
      spinner.stop();
      printJsonError(toJsonFailure(err, failure));
    } else {
      spinner.fail(failure.message);
    }
    await deps.exit(1);
  }
}

export async function secretsGet(
  key: string,
  options: SecretsGetOptions,
  deps: SecretsDeps = createSecretsDeps(),
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const scope = parseScope(options.scope);
    await requireSession(deps);
    if (deps.terminal.stdoutIsTTY && !options.yes && !deps.terminal.stdinIsTTY) {
      throw new SecretsCommandError(
        "Confirmation required. Re-run with --yes in non-interactive shells.",
        "invalid_option",
      );
    }
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Loading secret...";
    const target = await resolveTarget(api, projectId, options);
    const secret = findSecret(target, key, scope);
    spinner.stop();

    if (deps.terminal.stdoutIsTTY && !options.yes) {
      const confirmed = await deps.terminal.confirm(
        `Print the value of ${key} in ${target.location} to this terminal?`,
      );
      if (!confirmed) {
        ui.err.note("Cancelled");
        return;
      }
    }

    spinner.start("Decrypting...");
    // The granted read counts a use of the grant and is recorded, so the key is unlocked first: a
    // missing or wrong password must not cost a use.
    const { user, encryptedProjectKey } = await resolveProjectContext(api, projectId);
    let projectKey = await deps.unlockProjectKey(encryptedProjectKey, user);
    let row: EncryptedValue = secret;
    // The ordinary read of a protected environment has no ciphertext, and the server records
    // only the export call in the activity log.
    if (options.audit || options.grant !== undefined || target.environment.isProtected === true) {
      const granted = await readGrantedSecret(api, {
        projectId,
        target,
        secret,
        grant: options.grant,
      });
      row = granted.row;
      // The key was rotated between the two requests.
      if (granted.encryptedProjectKey !== encryptedProjectKey) {
        projectKey = await deps.unlockProjectKey(granted.encryptedProjectKey, user);
      }
    }
    const value = await decryptSecretValue(projectKey, row.encryptedValue, row);
    spinner.stop();

    trackEvent("cli_command_executed", { command: "secrets", action: "get", json });
    if (json) {
      printJson({
        projectId,
        environment: target.environment.name,
        folder: target.folder?.name ?? null,
        key: row.key,
        value,
        scope: row.scope,
        valueType: row.valueType,
      });
    } else {
      deps.terminal.writeValue(value);
    }
  } catch (err) {
    const failure = toSecretsFailure(err);
    spinner.stop();
    if (json) {
      printJsonError(toJsonFailure(err, failure));
    } else {
      ui.err.fail(failure.message);
    }
    await deps.exit(1);
  }
}

export async function secretsDelete(
  key: string,
  options: SecretsDeleteOptions,
  deps: SecretsDeps = createSecretsDeps(),
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const scope = parseScope(options.scope);
    await requireSession(deps);
    if (!options.yes && (json || !deps.terminal.stdinIsTTY)) {
      throw new SecretsCommandError(
        json
          ? "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt)."
          : "Confirmation required. Re-run with --yes in non-interactive shells.",
        "invalid_option",
      );
    }
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Loading secret...";
    const target = await resolveTarget(api, projectId, options);
    const secret = findSecret(target, key, scope);
    spinner.stop();

    if (!options.yes) {
      const confirmed = await deps.terminal.confirm(
        `Delete ${key} from ${target.location}? You can restore it from history.`,
      );
      if (!confirmed) {
        ui.err.note("Cancelled");
        return;
      }
    }

    spinner.start("Deleting...");
    await api.deleteSecret(secret.id);
    trackEvent("cli_command_executed", { command: "secrets", action: "delete", json });
    if (json) {
      spinner.stop();
      printJson({
        status: "deleted",
        projectId,
        environment: target.environment.name,
        folder: target.folder?.name ?? null,
        key,
      });
      return;
    }
    spinner.succeed(`Deleted ${key} from "${target.location}"`);
  } catch (err) {
    const failure = toSecretsFailure(err);
    if (json) {
      spinner.stop();
      printJsonError(toJsonFailure(err, failure));
    } else {
      spinner.fail(failure.message);
    }
    await deps.exit(1);
  }
}

export async function secretsScope(
  key: string,
  scope: string,
  options: SecretsScopeOptions,
  deps: SecretsDeps = createSecretsDeps(),
): Promise<void> {
  const json = !!options.json;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const newScope = parseNewScope(scope);
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Loading secret...";
    const target = await resolveTarget(api, projectId, options);
    const secret = findSecret(target, key);
    const isChanged = secret.scope !== newScope;

    if (isChanged) {
      spinner.text = "Changing scope...";
      // Without a value type, the API wrapper would store the secret as a string.
      await api.updateSecret({
        secretId: secret.id,
        scope: newScope,
        valueType: secret.valueType,
      });
    }

    trackEvent("cli_command_executed", { command: "secrets", action: "scope", json });
    if (json) {
      spinner.stop();
      printJson({
        status: isChanged ? "updated" : "unchanged",
        projectId,
        environment: target.environment.name,
        folder: target.folder?.name ?? null,
        key,
        scope: newScope,
      });
      return;
    }
    if (isChanged) {
      spinner.succeed(`Changed the scope of ${key} to ${newScope} in "${target.location}"`);
    } else {
      spinner.info(`${key} already has the scope ${newScope}`);
    }
  } catch (err) {
    const failure = toSecretsFailure(err);
    if (json) {
      spinner.stop();
      printJsonError(toJsonFailure(err, failure));
    } else {
      spinner.fail(failure.message);
    }
    await deps.exit(1);
  }
}

export function registerSecretsCommands(program: Command): void {
  const secretsCommand = program
    .command("secrets")
    .description("List, set, get, or delete secrets, or change a secret's scope")
    .option("-e, --environment <name>", "Environment name (required)")
    .option("--profile <name>", "List profile outputs and their sources")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option("-s, --scope <scope>", "Scope: client, server, or shared (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .option(
      "--details",
      "Add IDs, value types, dates, editors, and rotation policies (needs --json)",
    )
    .action(async (options: SecretsOptions) => {
      if (!options.environment) {
        const message =
          "Missing option -e, --environment <name>. Run `relic secrets --help` for usage.";
        ui.err.fail(message);
        if (options.json) printJsonError("invalid_option", message);
        await exitWithTelemetry(1);
      }
      await secrets(options);
    });

  secretsCommand
    .command("set")
    .description("Set a secret value from stdin or a hidden prompt")
    .argument("<key>", "Secret key")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-s, --scope <scope>", "Scope: client, server, or shared (optional)")
    .option("--type <type>", "Value type: string, number, or boolean (optional)")
    .option("--create-only", "Fail if the secret already exists")
    .option("--json", "Output machine-readable JSON")
    .action((key: string, options: SecretsSetOptions) => secretsSet(key, options));

  secretsCommand
    .command("get")
    .description("Decrypt and print one secret value")
    .argument("<key>", "Secret key")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
    .option("--grant <id>", "Use a specific approved access grant for a protected environment")
    .option("--audit", "Record this read in the project's activity log")
    .option("--json", "Output machine-readable JSON")
    .option("-y, --yes", "Skip the confirmation prompt when printing to a terminal")
    .action((key: string, options: SecretsGetOptions) => secretsGet(key, options));

  secretsCommand
    .command("delete")
    .description("Delete a secret")
    .argument("<key>", "Secret key")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
    .option("--json", "Output machine-readable JSON (needs --yes)")
    .option("-y, --yes", "Skip the confirmation prompt")
    .action((key: string, options: SecretsDeleteOptions) => secretsDelete(key, options));

  secretsCommand
    .command("scope")
    .description("Change a secret's scope without sending its value again")
    .argument("<key>", "Secret key")
    .argument("<scope>", "New scope: client, server, or shared")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Folder name (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("--json", "Output machine-readable JSON")
    .action((key: string, scope: string, options: SecretsScopeOptions) =>
      secretsScope(key, scope, options),
    );
}
