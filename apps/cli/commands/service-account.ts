import { type AccountKeys, unlockPrivateKey } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { getApi, type ProtectedApi, type ServiceAccount, UPGRADE_URL } from "../lib/api";
import {
  convexErrorData,
  failWithUpgradePrompt,
  hasActiveSession,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  PROJECT_ID_REQUIRED_MESSAGE,
  parseConvexError,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import { type Failure, toFailure } from "../lib/failure";
import { type JsonErrorCode, printJson, printJsonError } from "../lib/json";
import ora, { type Ora } from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EXPIRES_IN_DAYS = 365;

interface OidcOptions {
  github?: string;
  gitlab?: string;
  branch?: string;
  oidcIssuer?: string;
  oidcSubject?: string;
  oidcAudience?: string;
}

export interface ServiceAccountCreateOptions extends OidcOptions {
  project?: string;
  name: string;
  expiresIn?: string;
  json?: boolean;
}

export interface ServiceAccountListOptions {
  project?: string;
  json?: boolean;
}

interface OidcArgs {
  oidcIssuer?: string;
  oidcSubjectPattern?: string;
  oidcAudience?: string;
}

export interface ServiceAccountDeps {
  hasSession(): Promise<boolean>;
  resolveProjectId(projectId?: string): Promise<string | null>;
  getApi(): Pick<
    ProtectedApi,
    | "getFullUser"
    | "getProject"
    | "createServiceAccount"
    | "listServiceAccounts"
    | "revokeServiceAccount"
  >;
  /** Null when this device has neither the private key nor the password. */
  unlockPrivateKey(keys: AccountKeys): Promise<CryptoKey | null>;
  exit(code: number): Promise<never>;
}

const defaultDeps: ServiceAccountDeps = {
  hasSession: hasActiveSession,
  resolveProjectId: resolveProjectIdWithConfig,
  getApi,
  unlockPrivateKey,
  exit: exitWithTelemetry,
};

export class ServiceAccountCommandError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
  }
}

function invalidOption(message: string): ServiceAccountCommandError {
  return new ServiceAccountCommandError(message, "invalid_option");
}

function toServiceAccountFailure(err: unknown): Failure {
  const { code, message } = parseConvexError(err);
  if (code === "REQUEST_NOT_FOUND") return { code: "item_not_found", message };
  // Too many requests have the same code, but come with a wait and without a maximum.
  const limit = convexErrorData(err)?.limit;
  if (code === "RATE_LIMIT_EXCEEDED" && typeof limit === "number") {
    return { code: "limit_reached", message, limit };
  }
  // The upgrade prompt of the text output can wait for Enter, so JSON names the page instead.
  return code === "PRO_PLAN_REQUIRED"
    ? {
        code: "plan_required",
        message: `${message} Upgrade at ${UPGRADE_URL}`,
        upgradeUrl: UPGRADE_URL,
      }
    : toFailure(err);
}

async function handleError(
  spinner: Ora | null,
  err: unknown,
  deps: ServiceAccountDeps,
): Promise<never> {
  if (!spinner) {
    printJsonError(toServiceAccountFailure(err));
    return deps.exit(1);
  }
  const parsed = parseConvexError(err);
  if (parsed.code === "PRO_PLAN_REQUIRED") {
    await failWithUpgradePrompt(spinner, parsed.message, UPGRADE_URL);
  }
  spinner.fail(parsed.message);
  return deps.exit(1);
}

/** Null with `--json`, where nothing may reach stderr. */
function startSpinner(json: boolean | undefined): Ora | null {
  return json ? null : ora("Checking authentication...").start();
}

async function requireSession(deps: ServiceAccountDeps): Promise<void> {
  if (!(await deps.hasSession())) {
    throw new ServiceAccountCommandError(NOT_LOGGED_IN_MESSAGE, "not_logged_in");
  }
}

async function requireProjectId(deps: ServiceAccountDeps, projectOption?: string): Promise<string> {
  const projectId = await deps.resolveProjectId(projectOption);
  if (!projectId) {
    throw new ServiceAccountCommandError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
  }
  return projectId;
}

const PATH_SEGMENT = /^[A-Za-z0-9_.-]+$/;

function isValidPath(value: string, minSegments: number, maxSegments: number): boolean {
  const parts = value.split("/");
  return (
    parts.length >= minSegments &&
    parts.length <= maxSegments &&
    parts.every((part) => PATH_SEGMENT.test(part))
  );
}

const DEFAULT_OIDC_AUDIENCE = "relic";

export function resolveOidcArgs(options: OidcOptions): OidcArgs {
  if (options.github && options.gitlab) {
    throw invalidOption("Cannot use both --github and --gitlab.");
  }

  if (options.branch !== undefined && !options.github && !options.gitlab) {
    throw invalidOption("--branch requires --github or --gitlab.");
  }

  if (options.github) {
    if (!isValidPath(options.github, 2, 2)) {
      throw invalidOption("--github must be in the format org/repo (e.g. myorg/myrepo).");
    }
    const branch = options.branch ?? "*";
    const ref = branch === "*" ? "*" : `ref:refs/heads/${branch}`;
    return {
      oidcIssuer: "https://token.actions.githubusercontent.com",
      oidcSubjectPattern: `repo:${options.github}:${ref}`,
      oidcAudience: options.oidcAudience ?? DEFAULT_OIDC_AUDIENCE,
    };
  }

  if (options.gitlab) {
    // GitLab project paths may include nested subgroups: group/subgroup/.../project.
    if (!isValidPath(options.gitlab, 2, 21)) {
      throw invalidOption(
        "--gitlab must be in the format group/project or group/subgroup/project.",
      );
    }
    const branch = options.branch ?? "*";
    const ref = branch === "*" ? "*" : `ref_type:branch:ref:${branch}`;
    return {
      oidcIssuer: "https://gitlab.com",
      oidcSubjectPattern: `project_path:${options.gitlab}:${ref}`,
      oidcAudience: options.oidcAudience ?? DEFAULT_OIDC_AUDIENCE,
    };
  }

  const oidcIssuer = options.oidcIssuer;
  const oidcSubjectPattern = options.oidcSubject;
  const hasOidc = !!oidcIssuer || !!oidcSubjectPattern;
  return {
    oidcIssuer,
    oidcSubjectPattern,
    oidcAudience: hasOidc ? (options.oidcAudience ?? DEFAULT_OIDC_AUDIENCE) : options.oidcAudience,
  };
}

export function resolveExpiresAt(expiresIn?: string, now = Date.now()): number | undefined {
  if (expiresIn === undefined) return undefined;
  const trimmed = expiresIn.trim();
  const days = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRES_IN_DAYS) {
    throw invalidOption(
      `--expires-in must be a whole number of days between 1 and ${MAX_EXPIRES_IN_DAYS}.`,
    );
  }
  return now + days * DAY_MS;
}

export interface ServiceAccountRevokeOptions {
  project?: string;
  name?: string;
  id?: string;
  json?: boolean;
}

/** Picks the account to revoke by id or name, preferring active ones and refusing to guess. */
export function selectServiceAccountToRevoke(
  accounts: ServiceAccount[],
  options: Pick<ServiceAccountRevokeOptions, "name" | "id">,
): ServiceAccount {
  if (options.id) {
    const byId = accounts.find((sa) => sa.id === options.id);
    if (!byId) {
      throw new ServiceAccountCommandError(
        `Service account with id "${options.id}" not found.`,
        "item_not_found",
      );
    }
    if (byId.revokedAt) {
      throw new ServiceAccountCommandError(`Service account "${byId.name}" is already revoked.`);
    }
    return byId;
  }

  const name = options.name;
  if (!name) {
    throw invalidOption("Specify the service account with --name <name> or --id <id>.");
  }

  const matches = accounts.filter((sa) => sa.name === name);
  if (matches.length === 0) {
    throw new ServiceAccountCommandError(`Service account "${name}" not found.`, "item_not_found");
  }

  const active = matches.filter((sa) => !sa.revokedAt);
  if (active.length === 0) {
    throw new ServiceAccountCommandError(`Service account "${name}" is already revoked.`);
  }
  if (active.length > 1) {
    const ids = active.map((sa) => `${sa.id} (${sa.tokenPrefix}...)`).join(", ");
    throw new ServiceAccountCommandError(
      `Multiple active service accounts are named "${name}": ${ids}. Use --id <id> to choose one.`,
    );
  }
  return active[0]!;
}

/** The token, once, on a line of its own so it can be copied, and how to use it in CI. */
export function renderServiceToken(
  rawToken: string,
  options: OidcOptions,
  oidcArgs: OidcArgs,
  to: ui.Printer = ui.out,
): void {
  to.blank();
  to.line(rawToken);
  to.blank();
  to.hint("This service token is shown once. Store it in your CI provider's secret storage.");
  to.hint("Set it as RELIC_SERVICE_TOKEN in your pipeline environment.");
  if (oidcArgs.oidcIssuer) renderOidcInstructions(options, oidcArgs, to);
}

function renderOidcInstructions(options: OidcOptions, oidcArgs: OidcArgs, to: ui.Printer): void {
  to.blank();
  to.title("OIDC trust policy");
  if (oidcArgs.oidcSubjectPattern) to.line(oidcArgs.oidcSubjectPattern);
  to.blank();

  if (options.github) {
    to.hint(
      'GitHub Actions requests the OIDC token automatically. Add "id-token: write" to the permissions of your workflow.',
    );
    if (oidcArgs.oidcAudience && oidcArgs.oidcAudience !== DEFAULT_OIDC_AUDIENCE) {
      to.warn(
        `The CLI requests GitHub tokens with audience "${DEFAULT_OIDC_AUDIENCE}". With audience "${oidcArgs.oidcAudience}", fetch the token yourself and set RELIC_OIDC_TOKEN.`,
      );
    }
  } else if (options.gitlab) {
    to.hint("In GitLab CI, add an ID token named RELIC_OIDC_TOKEN to your job:");
    to.blank();
    to.line("id_tokens:");
    to.line("  RELIC_OIDC_TOKEN:");
    to.line(`    aud: ${oidcArgs.oidcAudience ?? DEFAULT_OIDC_AUDIENCE}`);
  } else {
    to.hint("Set RELIC_OIDC_TOKEN to your CI provider's OIDC token at runtime.");
  }
}

function toIso(timestamp?: number): string | null {
  return timestamp === undefined ? null : new Date(timestamp).toISOString();
}

function toServiceAccountJson(account: ServiceAccount) {
  return {
    id: account.id,
    name: account.name,
    publicKey: account.publicKey,
    tokenPrefix: account.tokenPrefix,
    oidcIssuer: account.oidcIssuer ?? null,
    oidcSubjectPattern: account.oidcSubjectPattern ?? null,
    oidcAudience: account.oidcAudience ?? null,
    expiresAt: toIso(account.expiresAt),
    revokedAt: toIso(account.revokedAt),
    lastUsedAt: toIso(account.lastUsedAt),
    createdAt: new Date(account.createdAt).toISOString(),
  };
}

export async function serviceAccountCreate(
  options: ServiceAccountCreateOptions,
  deps: ServiceAccountDeps = defaultDeps,
) {
  const spinner = startSpinner(options.json);

  try {
    const oidcArgs = resolveOidcArgs(options);
    const expiresAt = resolveExpiresAt(options.expiresIn);

    await requireSession(deps);

    if (spinner) spinner.text = "Loading configuration...";
    const projectId = await requireProjectId(deps, options.project);

    if (spinner) spinner.text = "Fetching project details...";
    const api = deps.getApi();
    const user = await api.getFullUser();

    const { publicKey, encryptedPrivateKey, salt } = user;
    if (!publicKey || !encryptedPrivateKey || !salt) {
      throw new ServiceAccountCommandError(NO_KEYS_MESSAGE, "no_keys");
    }

    // After the keys, because an account without them has no password to unlock.
    const privateKey = await deps.unlockPrivateKey({ encryptedPrivateKey, salt, publicKey });
    if (!privateKey) {
      throw new ServiceAccountCommandError(NO_PASSWORD_MESSAGE, "password_required");
    }

    const project = await api.getProject(projectId);

    if (spinner) spinner.text = "Generating service account keys...";
    const { createServiceAccountKeys, unwrapAESKeyWithRSA, wrapAESKeyWithRSA, importPublicKey } =
      await import("@repo/crypto");
    const { generateServiceToken, extractServiceTokenPrefix, hashKey } =
      await import("@repo/backend/convex/lib/crypto");

    const rawToken = generateServiceToken();
    const hashedToken = await hashKey(rawToken);
    const tokenPrefix = extractServiceTokenPrefix(rawToken);

    const saKeys = await createServiceAccountKeys(rawToken);

    const projectKey = await unwrapAESKeyWithRSA(project.encryptedProjectKey, privateKey);

    const saPublicKey = await importPublicKey(saKeys.publicKey);
    const encryptedProjectKey = await wrapAESKeyWithRSA(projectKey, saPublicKey);

    if (spinner) spinner.text = "Creating service account...";
    const created = await api.createServiceAccount({
      projectId,
      name: options.name,
      publicKey: saKeys.publicKey,
      encryptedPrivateKey: saKeys.encryptedPrivateKey,
      salt: saKeys.salt,
      encryptedProjectKey,
      hashedToken,
      tokenPrefix,
      expiresAt,
      ...oidcArgs,
    });

    if (spinner) {
      spinner.succeed("Service account created");
      renderServiceToken(rawToken, options, oidcArgs);
    } else {
      printJson({
        id: created.id,
        // The server stores the name trimmed.
        name: options.name.trim(),
        tokenPrefix: created.tokenPrefix,
        token: rawToken,
        expiresAt: toIso(expiresAt),
        oidcIssuer: oidcArgs.oidcIssuer ?? null,
        oidcSubjectPattern: oidcArgs.oidcSubjectPattern ?? null,
        oidcAudience: oidcArgs.oidcAudience ?? null,
      });
    }

    trackEvent("service_account_created", { hasOidc: !!oidcArgs.oidcIssuer });
  } catch (err) {
    await handleError(spinner, err, deps);
  }
}

function formatDate(timestamp?: number): string {
  return timestamp ? new Date(timestamp).toLocaleDateString() : "never";
}

function accountStatus(account: ServiceAccount, now: number): string {
  if (account.revokedAt) return "revoked";
  return account.expiresAt && account.expiresAt < now ? "expired" : "active";
}

/** The accounts, then the trust policy of each one that has OIDC. */
export function renderServiceAccounts(
  accounts: ServiceAccount[],
  to: ui.Printer = ui.out,
  now = Date.now(),
): void {
  if (accounts.length === 0) {
    to.note("No service accounts in this project");
    return;
  }

  to.table(
    [
      { header: "NAME" },
      { header: "STATUS" },
      { header: "TOKEN", style: ui.secondary },
      { header: "EXPIRES" },
      { header: "USED" },
      { header: "CREATED", style: ui.secondary },
      { header: "ID", style: ui.secondary },
    ],
    accounts.map((account) => [
      account.name,
      accountStatus(account, now),
      `${account.tokenPrefix}...`,
      formatDate(account.expiresAt),
      formatDate(account.lastUsedAt),
      formatDate(account.createdAt),
      account.id,
    ]),
  );

  const trusted = accounts.filter((account) => account.oidcIssuer);
  if (trusted.length === 0) return;
  to.blank();
  to.title("OIDC trust policies");
  for (const account of trusted) {
    to.tree({
      label: account.name,
      children: [
        { label: `Issuer   ${account.oidcIssuer}` },
        { label: `Subject  ${account.oidcSubjectPattern ?? ""}`.trimEnd() },
      ],
    });
  }
}

export async function serviceAccountList(
  options: ServiceAccountListOptions,
  deps: ServiceAccountDeps = defaultDeps,
) {
  const spinner = startSpinner(options.json);

  try {
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);

    if (spinner) spinner.text = "Fetching service accounts...";
    const accounts = await deps.getApi().listServiceAccounts(projectId);

    if (!spinner) {
      printJson(accounts.map(toServiceAccountJson));
      return;
    }
    spinner.stop();

    renderServiceAccounts(accounts);
  } catch (err) {
    await handleError(spinner, err, deps);
  }
}

export async function serviceAccountRevoke(
  options: ServiceAccountRevokeOptions,
  deps: ServiceAccountDeps = defaultDeps,
) {
  const spinner = startSpinner(options.json);

  try {
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);

    if (spinner) spinner.text = "Fetching service accounts...";
    const api = deps.getApi();
    const accounts = await api.listServiceAccounts(projectId);
    const target = selectServiceAccountToRevoke(accounts, options);

    if (spinner) spinner.text = "Revoking service account...";
    await api.revokeServiceAccount(target.id);

    if (spinner) spinner.succeed(`Revoked service account "${target.name}"`);
    else printJson({ id: target.id, name: target.name, revoked: true });

    trackEvent("service_account_revoked", {});
  } catch (err) {
    await handleError(spinner, err, deps);
  }
}
