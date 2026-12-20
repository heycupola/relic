import type { ResolvedProfile } from "../profiles";
import type { SecretScope } from "../types";
import pc from "picocolors";
import { findAdapterFactory, supportedTargets } from "./index";
import {
  computePlan,
  formatPlan,
  hasChanges,
  isProductionLikeName,
  type PushPlan,
  redact,
  secretsToWrite,
} from "./plan";
import { buildReceiptDraft, type ReceiptDraft, sanitizeDestination } from "./receipts";
import {
  PushError,
  type PushDeps,
  PushExitCode,
  type PushExitCodeValue,
  type PushOptions,
  PushUsageError,
} from "./types";
import { splitList } from "./util";

export interface RelicSecretsRequest {
  scopes?: SecretScope[];
  /** When set, only the profile's projection may be returned, keyed by output name. */
  profile?: ResolvedProfile;
  push: { target: string; destination?: string; dryRun?: boolean };
}

const SCOPES: SecretScope[] = ["client", "server", "shared"];
const MAX_DESTINATION_LENGTH = 200;
const PROFILE_FORBIDDEN_FLAGS = [
  ["prune", "--prune"],
  ["scope", "--scope"],
  ["folder", "--folder"],
] as const;
const CREDENTIAL_ENV = /TOKEN|SECRET|PASSWORD|KEY/i;

export interface ReceiptRecorder {
  projectId: string;
  record(draft: ReceiptDraft): Promise<void>;
}

export interface PushContext {
  deps: PushDeps;
  readProfile(options: {
    profile: string;
    environment?: string;
    project?: string;
  }): Promise<ResolvedProfile>;
  loadSecrets(
    options: PushOptions,
    request: RelicSecretsRequest,
  ): Promise<{ secrets: Record<string, string> }>;
  confirm(message: string): Promise<boolean>;
  /** Pins the login and project. The recorder must not touch storage until record(). */
  beginReceipt?(): Promise<ReceiptRecorder>;
  isInteractive: boolean;
  isCi: boolean;
  status(text: string): void;
  stopStatus(): void;
  out(line?: string): void;
  err(line?: string): void;
}

export interface PushResult {
  exitCode: PushExitCodeValue;
  target?: string;
  plan?: PushPlan;
  applied: boolean;
  receipt?: "recorded" | "failed";
}

export function parseScopes(value: string | undefined): SecretScope[] {
  const scopes = splitList(value).map((scope) => scope.toLowerCase());
  const invalid = scopes.filter((scope) => !SCOPES.includes(scope as SecretScope));
  if (invalid.length > 0) {
    throw new PushUsageError(
      `Invalid --scope: ${invalid.join(", ")}`,
      "Use client, server, or shared (comma separated for several, e.g. client,shared).",
    );
  }
  return [...new Set(scopes)] as SecretScope[];
}

function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function assertProfileFlags(options: PushOptions): void {
  if (options.profile === undefined) return;

  const forbidden = PROFILE_FORBIDDEN_FLAGS.filter(([key]) => options[key] !== undefined).map(
    ([, flag]) => flag,
  );
  if (forbidden.length > 0) {
    throw new PushUsageError(
      `${forbidden.join(", ")} cannot be combined with --profile.`,
      "A profile push writes exactly the profile's keys and never removes remote secrets.",
    );
  }
}

function assertReceiptAllowed(options: PushOptions, ctx: PushContext): void {
  if (!options.recordReceipt) return;
  if (ctx.isCi || ctx.deps.env.RELIC_API_KEY || ctx.deps.env.RELIC_SERVICE_TOKEN) {
    throw new PushUsageError(
      "--record-receipt requires a login session outside CI, without RELIC_API_KEY or RELIC_SERVICE_TOKEN.",
      "Run `relic login` without tokens or omit --record-receipt.",
    );
  }
}

async function beginReceipt(ctx: PushContext): Promise<ReceiptRecorder> {
  if (!ctx.beginReceipt) throw new PushUsageError("--record-receipt is not supported here.");
  try {
    return await ctx.beginReceipt();
  } catch (err) {
    if (err instanceof PushError) throw err;
    throw new PushError(
      "Cannot verify the login and project for the receipt.",
      PushExitCode.AuthRequired,
      "Check your project and run `relic login`.",
    );
  }
}

function credentialValues(env: Record<string, string | undefined>): string[] {
  return Object.entries(env)
    .filter(([name, value]) => CREDENTIAL_ENV.test(name) && !!value)
    .map(([, value]) => value as string);
}

async function resolvePushProfile(
  options: PushOptions,
  ctx: PushContext,
): Promise<ResolvedProfile | undefined> {
  if (options.profile === undefined) return undefined;

  let profile: ResolvedProfile;
  try {
    profile = await ctx.readProfile({
      profile: options.profile,
      environment: options.environment,
      project: options.project,
    });
  } catch (err) {
    if (err instanceof PushError) throw err;
    throw new PushUsageError(err instanceof Error ? err.message : String(err));
  }

  if (profile.bindings.length === 0) {
    throw new PushUsageError(
      `Profile "${profile.name}" has no keys to push.`,
      `Add keys under [profiles.${profile.name}.keys] in relic.toml.`,
    );
  }
  return profile;
}

function assertProjection(secrets: Record<string, string>, profile: ResolvedProfile): void {
  const expected = new Set(profile.bindings.map((binding) => binding.as));
  const actual = Object.keys(secrets);
  const unexpected = actual.filter((name) => !expected.has(name));
  const missing = [...expected].filter((name) => !Object.hasOwn(secrets, name));
  if (unexpected.length > 0 || missing.length > 0) {
    throw new PushError(
      `Loaded secrets do not match profile "${profile.name}"; refusing to push.`,
      PushExitCode.Failure,
    );
  }
}

export async function executePush(options: PushOptions, ctx: PushContext): Promise<PushResult> {
  let secretValues: string[] = [];
  let target: string | undefined;
  let plan: PushPlan | undefined;

  try {
    if (!options.environment) {
      throw new PushUsageError("--environment is required.");
    }
    if (!options.target) {
      throw new PushUsageError(
        "--target is required.",
        `Supported targets: ${supportedTargets()}.`,
      );
    }

    assertProfileFlags(options);
    assertReceiptAllowed(options, ctx);
    const scopes = parseScopes(options.scope);

    const factory = findAdapterFactory(options.target);
    if (!factory) {
      throw new PushUsageError(
        `Unknown target: ${options.target}`,
        `Supported targets: ${supportedTargets()}.`,
      );
    }

    const profile = await resolvePushProfile(options, ctx);
    const environment = profile?.environment ?? options.environment;
    target = factory.id;
    const recorder = options.recordReceipt && !options.dryRun ? await beginReceipt(ctx) : undefined;

    ctx.status(`Connecting to ${factory.label}...`);
    const adapter = await factory.create(options, ctx.deps);
    let destination = options.recordReceipt
      ? sanitizeDestination(redact(adapter.destination, credentialValues(ctx.deps.env)), adapter.id)
      : adapter.destination;

    ctx.status(`Reading existing ${factory.label} secrets...`);
    const remote = await adapter.list();

    ctx.status("Fetching secrets from Relic...");
    const { secrets } = await ctx.loadSecrets(
      { ...options, environment, ...(recorder && { project: recorder.projectId }) },
      {
        scopes: scopes.length > 0 ? scopes : undefined,
        ...(profile ? { profile } : {}),
        push: {
          target: adapter.id,
          destination: destination.slice(0, MAX_DESTINATION_LENGTH),
          dryRun: options.dryRun ? true : undefined,
        },
      },
    );
    secretValues = Object.values(secrets);
    if (options.recordReceipt)
      destination = sanitizeDestination(redact(destination, secretValues), adapter.id);
    if (profile) assertProjection(secrets, profile);
    ctx.stopStatus();

    const prune = !profile && !!options.prune;
    plan = computePlan(secrets, remote, prune);
    const toWrite = secretsToWrite(secrets, plan);

    ctx.out();
    for (const line of formatPlan(plan, {
      label: adapter.label,
      destination,
      prune,
      profile: profile?.name,
    })) {
      ctx.out(line);
    }
    ctx.out();

    const problems = adapter.validate?.(toWrite) ?? [];
    if (problems.length > 0) {
      for (const problem of problems) ctx.err(`  ${pc.red("✗")} ${problem}`);
      throw new PushUsageError(
        `${adapter.label} cannot accept ${pluralize(problems.length, "secret")} as-is.`,
        profile
          ? `Rename the output in profile "${profile.name}" or fix the value in Relic.`
          : "Rename or fix them in Relic, or narrow the push with --folder or --scope.",
      );
    }

    if (options.dryRun) {
      ctx.out(pc.dim("  Dry run: no changes were made."));
      return { exitCode: PushExitCode.Success, target, plan, applied: false };
    }

    if (!hasChanges(plan)) {
      ctx.out(`  ${pc.green("✓")} ${adapter.label} is already in sync.`);
      return { exitCode: PushExitCode.Success, target, plan, applied: false };
    }

    if (!options.yes) {
      if (!ctx.isInteractive || ctx.isCi) {
        throw new PushUsageError(
          "Refusing to write secrets in a non-interactive session without --yes.",
          "Review the plan above (or run with --dry-run), then re-run with --yes.",
        );
      }

      const needsConfirmation =
        adapter.productionLike || isProductionLikeName(environment) || plan.remove.length > 0;

      if (needsConfirmation) {
        const confirmed = await ctx.confirm(
          `Apply these changes to ${adapter.label} ${destination}?`,
        );
        if (!confirmed) {
          ctx.err(pc.dim("  Push cancelled. No changes were made."));
          return { exitCode: PushExitCode.Cancelled, target, plan, applied: false };
        }
      }
    }

    const written = Object.keys(toWrite);
    if (written.length > 0) {
      ctx.status(`Writing ${pluralize(written.length, "secret")} to ${adapter.label}...`);
      await adapter.upsert(toWrite);
    }
    if (plan.remove.length > 0) {
      ctx.status(`Removing ${pluralize(plan.remove.length, "secret")} from ${adapter.label}...`);
      await adapter.delete(plan.remove);
    }
    ctx.stopStatus();

    const summary = [`${plan.add.length} added`, `${plan.update.length} updated`];
    if (prune) summary.push(`${plan.remove.length} removed`);
    ctx.out(
      `  ${pc.green("✓")} Pushed to ${adapter.label} ${pc.dim(destination)} ${pc.dim(`(${summary.join(", ")})`)}`,
    );

    const result: PushResult = { exitCode: PushExitCode.Success, target, plan, applied: true };
    if (recorder && (written.length || plan.remove.length)) {
      // All adapter calls succeeded. A local failure must never suggest retrying a push.
      try {
        const draft = buildReceiptDraft({
          written,
          removed: plan.remove,
          environment,
          target: adapter.id,
          destination,
          profile,
          folder: options.folder,
        });
        await recorder.record(draft);
        result.receipt = "recorded";
        ctx.out(pc.dim("  Recorded a local deployment receipt (names only)."));
      } catch {
        result.receipt = "failed";
        ctx.err(pc.yellow("  The push succeeded, but no local deployment receipt was recorded."));
      }
    }
    return result;
  } catch (err) {
    ctx.stopStatus();
    const message = redact(err instanceof Error ? err.message : String(err), secretValues);

    const upgradeUrl = (err as { upgradeUrl?: unknown } | null)?.upgradeUrl;
    if (typeof upgradeUrl === "string") {
      ctx.err(`  ${pc.red("✗")} ${message}`);
      ctx.err(pc.dim(`    Upgrade at: ${upgradeUrl}`));
      return { exitCode: PushExitCode.Failure, target, plan, applied: false };
    }

    ctx.err(`  ${pc.red("✗")} ${message}`);
    if (err instanceof PushError && err.hint) {
      ctx.err(`    ${pc.dim(err.hint)}`);
    }
    return {
      exitCode: err instanceof PushError ? err.exitCode : PushExitCode.Failure,
      target,
      plan,
      applied: false,
    };
  }
}
