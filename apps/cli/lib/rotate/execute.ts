import pc from "picocolors";
import { findAdapterFactory, supportedTargets } from "../push/index";
import { findRotationAdapterFactory, supportedRotationProviders } from "./index";
import {
  type CreatedCredential,
  type RotateOptions,
  type RotationAdapter,
  type RotationDeps,
  type RotationProviderId,
  RotationError,
} from "./types";

export interface RotationTargetSecret {
  id: string;
  key: string;
  encryptedValue: string;
  valueType: "string" | "number" | "boolean";
  scope: "client" | "server" | "shared";
  folderId?: string;
}

export interface RotationTarget {
  projectId: string;
  environmentId: string;
  environmentName: string;
  folderId?: string;
  folderName?: string;
  secret: RotationTargetSecret;
}

export interface StoreSecretInput {
  environmentId: string;
  folderId?: string;
  secretId: string;
  key: string;
  encryptedValue: string;
  valueType: "string" | "number" | "boolean";
  scope: "client" | "server" | "shared";
}

export interface RotationContext {
  deps: RotationDeps;
  target: RotationTarget;
  configuredPushTargets: string[];
  decrypt(encryptedValue: string): Promise<string>;
  encrypt(value: string): Promise<string>;
  storeSecret(input: StoreSecretInput): Promise<void>;
  confirm(message: string): Promise<boolean>;
  /** Runs `relic push` for one target; resolves with the child exit code. */
  runPush(target: string): Promise<number>;
  /** Test seam; defaults to the registered provider adapter for `options.provider`. */
  createAdapter?(options: RotateOptions, deps: RotationDeps): Promise<RotationAdapter>;
  isInteractive: boolean;
  status(text: string): void;
  stopStatus(): void;
  out(line?: string): void;
  err(line?: string): void;
}

export interface RotationResult {
  exitCode: number;
  provider?: RotationProviderId;
  stored: boolean;
  pushed: string[];
  revoked: boolean;
}

function splitList(values: string | string[] | undefined): string[] {
  if (!values) return [];
  const list = Array.isArray(values) ? values : [values];
  return list
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

/** Resolves explicit `--push-target` flags, or `[push] targets` when `--push` is set. */
export function resolvePushTargets(
  options: Pick<RotateOptions, "push" | "pushTarget">,
  configuredTargets: string[],
): string[] {
  const explicit = splitList(options.pushTarget);
  if (options.push && explicit.length === 0 && configuredTargets.length === 0) {
    throw new RotationError("No push targets configured.", {
      code: "USAGE",
      hint: 'Add [push] targets = ["vercel"] to relic.toml, or pass --push-target <target>.',
    });
  }

  const selected = explicit.length > 0 ? explicit : options.push ? configuredTargets : [];
  const targets = [...new Set(selected.map((target) => target.trim().toLowerCase()))].filter(
    Boolean,
  );

  const invalid = targets.filter((target) => !findAdapterFactory(target));
  if (invalid.length > 0) {
    throw new RotationError(`Unknown push target: ${invalid.join(", ")}`, {
      code: "USAGE",
      hint: `Supported targets: ${supportedTargets()}.`,
    });
  }
  return targets;
}

function secretLocation(target: RotationTarget): string {
  const folder = target.folderName ? `${target.folderName}/` : "";
  return `${target.environmentName}/${folder}${target.secret.key}`;
}

export async function executeRotation(
  options: RotateOptions,
  ctx: RotationContext,
): Promise<RotationResult> {
  let adapter: RotationAdapter | undefined;
  let created: CreatedCredential | undefined;
  let stored = false;
  let revoked = false;
  const pushed: string[] = [];
  let provider: RotationProviderId | undefined;

  const fail = (err: unknown, fallbackHint?: string): RotationResult => {
    ctx.stopStatus();
    const isRotationError = err instanceof RotationError;
    const message = err instanceof Error ? err.message : String(err);
    const hint = isRotationError ? err.hint : undefined;
    ctx.err(`  ${pc.red("✗")} ${message}`);
    const finalHint = hint ?? fallbackHint;
    if (finalHint) {
      ctx.err(`    ${pc.dim(finalHint)}`);
    }
    return {
      exitCode: isRotationError && err.code === "USAGE" ? 2 : 1,
      provider,
      stored,
      pushed,
      revoked,
    };
  };

  try {
    const factory = findRotationAdapterFactory(options.provider);
    if (!factory) {
      throw new RotationError(`Unknown provider: ${options.provider}`, {
        code: "USAGE",
        hint: `Supported providers: ${supportedRotationProviders()}.`,
      });
    }
    provider = factory.id;

    if (!options.yes && !ctx.isInteractive) {
      throw new RotationError(
        "Refusing to rotate without confirmation in a non-interactive session.",
        {
          code: "USAGE",
          hint: "Review the change, then re-run with --yes.",
        },
      );
    }
    if (ctx.target.secret.valueType !== "string") {
      throw new RotationError("Only string secrets can be rotated.", { code: "USAGE" });
    }

    const pushTargets = resolvePushTargets(options, ctx.configuredPushTargets);

    ctx.status(`Connecting to ${factory.label}...`);
    adapter = await (ctx.createAdapter
      ? ctx.createAdapter(options, ctx.deps)
      : factory.create(options, ctx.deps));

    ctx.status(`Decrypting ${secretLocation(ctx.target)}...`);
    const oldValue = await ctx.decrypt(ctx.target.secret.encryptedValue);

    ctx.status(`Creating a new ${factory.label} credential...`);
    created = await adapter.create(oldValue);
    if (!created.value) {
      throw new RotationError(`${factory.label} returned an empty credential.`);
    }

    ctx.status("Encrypting and saving the new secret...");
    const encrypted = await ctx.encrypt(created.value);
    await ctx.storeSecret({
      environmentId: ctx.target.environmentId,
      folderId: ctx.target.folderId,
      secretId: ctx.target.secret.id,
      key: ctx.target.secret.key,
      encryptedValue: encrypted,
      valueType: ctx.target.secret.valueType,
      scope: ctx.target.secret.scope,
    });
    stored = true;
    ctx.stopStatus();
    ctx.out(
      `  ${pc.green("✓")} Stored ${created.newCredentialLabel} as a new version of ${secretLocation(ctx.target)}`,
    );

    for (const target of pushTargets) {
      ctx.status(`Pushing secrets to ${target}...`);
      ctx.stopStatus();
      const exitCode = await ctx.runPush(target);
      if (exitCode !== 0) {
        throw new RotationError(`Push to ${target} failed (exit ${exitCode}).`, {
          hint: "The new credential is saved in Relic, but the old credential was not revoked.",
        });
      }
      pushed.push(target);
    }

    const confirmed =
      options.yes === true ||
      (await ctx.confirm(
        `Revoke the old ${created.oldCredentialLabel}? The new credential is saved${
          pushed.length > 0 ? " and pushed" : ""
        }.`,
      ));
    if (!confirmed) {
      if (created.pendingUntilRevoke) {
        await ctx.storeSecret({
          environmentId: ctx.target.environmentId,
          folderId: ctx.target.folderId,
          secretId: ctx.target.secret.id,
          key: ctx.target.secret.key,
          encryptedValue: ctx.target.secret.encryptedValue,
          valueType: ctx.target.secret.valueType,
          scope: ctx.target.secret.scope,
        });
        stored = false;
        ctx.out(
          pc.yellow(
            `  Old ${created.oldCredentialLabel} was not revoked. Restored the previous secret value.`,
          ),
        );
        if (pushed.length > 0) {
          ctx.out(pc.yellow(`  Re-push ${pushed.join(", ")} with the restored value.`));
        }
      } else {
        ctx.out(
          pc.yellow(
            `  Old ${created.oldCredentialLabel} was not revoked. ${created.newCredentialLabel} is active and saved; revoke the old credential manually when ready.`,
          ),
        );
      }
      return { exitCode: 0, provider, stored, pushed, revoked: false };
    }

    ctx.status(`Revoking old ${created.oldCredentialLabel}...`);
    try {
      await adapter.revoke(oldValue, created);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new RotationError(`Failed to revoke old ${created.oldCredentialLabel}: ${message}`, {
        hint: `The new credential is saved${pushed.length > 0 ? " and pushed" : ""}. Revoke the old credential manually.`,
      });
    }
    revoked = true;
    ctx.stopStatus();
    ctx.out(`  ${pc.green("✓")} Revoked old ${created.oldCredentialLabel}`);
    return { exitCode: 0, provider, stored, pushed, revoked };
  } catch (err) {
    ctx.stopStatus();
    let cleanupHint: string | undefined;
    if (created && !stored && adapter?.discard) {
      try {
        await adapter.discard(created);
        cleanupHint = "The new credential could not be saved and was removed at the provider.";
      } catch {
        cleanupHint = "The new credential could not be saved; remove it manually at the provider.";
      }
    }
    return fail(err, cleanupHint);
  }
}
