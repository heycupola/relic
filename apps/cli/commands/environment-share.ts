import * as p from "@clack/prompts";
import { getPasswordFromStorage, PasswordPromptCancelledError } from "@repo/auth";
import { api, type Id } from "@repo/backend";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import type { Command } from "commander";
import type { FunctionArgs } from "convex/server";
import { fingerprintPublicKey, formatFingerprint, toTerminalText } from "../lib/access-request";
import { getApi } from "../lib/api";
import {
  hasActiveSession,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  parseConvexError,
  PROJECT_ID_REQUIRED_MESSAGE,
  resolveProjectIdWithConfig,
} from "../lib/cli";
import {
  assertDesktopAllowed,
  DesktopConsentError,
  type DesktopFlags,
  desktopMode,
  readTicket,
  requestDesktopConsent,
} from "../lib/desktop-consent";
import {
  checkPublicationReview,
  environmentShareAction,
  type EnvironmentPage,
  type EnvironmentReview,
  EnvironmentShareError,
  openPublication,
  preparePublication,
  sourcePath,
} from "../lib/environment-share";
import { changedSinceReview, type Failure, toJsonFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import { ProfileError, readProfile } from "../lib/profiles";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import { commandExists, getAuthMode, isCiEnvironment, runWithEnv } from "./run";

type ShareId = Id<"environmentShare">;
type ShareTarget =
  | { projectId: Id<"project">; environment: string; email: string }
  | { shareId: ShareId };
const endpoints = api.environmentShare;

export interface ShareCommandDeps {
  isLocalLogin: () => boolean;
  isTerminal: () => boolean;
  hasActiveSession: () => Promise<boolean>;
  confirm: (message: string) => Promise<boolean>;
  revoke: (shareId: ShareId) => Promise<unknown>;
  exit: (code: number) => Promise<never>;
}

const defaultShareDeps: ShareCommandDeps = {
  isLocalLogin: () => getAuthMode() === "session" && !isCiEnvironment(),
  isTerminal: () => !!process.stdout.isTTY && !!process.stdin.isTTY,
  hasActiveSession,
  confirm: async (message) => (await p.confirm({ message, initialValue: false })) === true,
  revoke: (shareId) => getApi().withClient((c) => c.mutation(endpoints.revoke, { shareId })),
  exit: exitWithTelemetry,
};

async function identity() {
  const user = await getApi().getFullUser();
  const { publicKey, encryptedPrivateKey, salt } = user;
  if (!publicKey || !encryptedPrivateKey || !salt) throw new EnvironmentShareError(NO_KEYS_MESSAGE);
  return {
    id: user.id,
    publicKey,
    async unlock() {
      const password = await getPasswordFromStorage();
      if (!password) throw new EnvironmentShareError(NO_PASSWORD_MESSAGE);
      return decryptPrivateKeyWithPassword(encryptedPrivateKey, password, salt);
    },
  };
}

export function toShareFailure(err: unknown): Failure {
  if (err instanceof DesktopConsentError) return { code: err.code, message: err.message };
  const server = parseConvexError(err);
  const message =
    err instanceof EnvironmentShareError ||
    err instanceof ProfileError ||
    err instanceof PasswordPromptCancelledError
      ? err.message
      : server.code
        ? server.message
        : "Environment share failed. Check the selection, login and encryption keys.";
  if (changedSinceReview(err)) return { code: "review_changed", message };
  // The server looks the environment up by its name.
  if (server.code === "ENVIRONMENT_NOT_FOUND") return { code: "environment_not_found", message };
  return { code: err instanceof EnvironmentShareError ? err.code : "failed", message };
}

async function localAction(
  action: () => Promise<void>,
  {
    needsTerminal = true,
    json = false,
    prepare,
  }: {
    needsTerminal?: boolean;
    json?: boolean;
    /** Runs before every other check. */
    prepare?: () => Promise<void>;
  } = {},
  deps: ShareCommandDeps = defaultShareDeps,
) {
  try {
    await prepare?.();
    if (!deps.isLocalLogin()) {
      throw new EnvironmentShareError("Environment sharing requires your own login outside CI.");
    }
    if (needsTerminal && !deps.isTerminal()) {
      throw new EnvironmentShareError("A terminal is required to review this action.");
    }
    if (!(await deps.hasActiveSession())) throw new EnvironmentShareError(NOT_LOGGED_IN_MESSAGE);
    await action();
  } catch (err) {
    const own = toShareFailure(err);
    const { message } = own;
    if (json) {
      const failure = toJsonFailure(err, own);
      printJsonError({ ...failure, message: toTerminalText(failure.message) });
    } else if (message.startsWith("Cancelled")) ui.err.note(toTerminalText(message));
    else ui.err.fail(toTerminalText(message));
    await deps.exit(1);
  }
}

/** What the owner checks before a publication: the recipient, and the name of every key. */
export function renderPublicationReview(
  {
    projectName,
    descriptor,
    entries,
  }: Pick<EnvironmentReview, "projectName" | "entries"> & {
    descriptor: Pick<
      EnvironmentReview["descriptor"],
      "environment" | "recipientEmail" | "recipientFingerprint"
    >;
  },
  to: ui.Printer = ui.out,
): void {
  to.kv([
    ["Project", toTerminalText(projectName)],
    ["Environment", toTerminalText(descriptor.environment)],
    ["Recipient", toTerminalText(descriptor.recipientEmail)],
    ["Fingerprint", formatFingerprint(descriptor.recipientFingerprint)],
  ]);
  to.hint("Verify this fingerprint with the recipient using `relic env shares`");
  to.blank();
  to.title(`Every key in this environment, including folders (${entries.length})`);
  for (const entry of entries) to.line(toTerminalText(sourcePath(entry)));
  to.blank();
  to.warn("This read-only share has no expiry. Already delivered values cannot be recalled.");
}

async function confirmPublication(review: EnvironmentReview) {
  renderPublicationReview(review);
  const answer = await p.text({ message: "Type the recipient's email to publish this revision" });
  return (
    typeof answer === "string" &&
    answer.trim().toLowerCase() === review.descriptor.recipientEmail.toLowerCase()
  );
}

export interface PublicationDeps extends ShareCommandDeps {
  resolveProject: (projectId?: string) => Promise<string | null>;
  identity: () => Promise<{ id: string; unlock: () => Promise<CryptoKey> }>;
  review: (target: ShareTarget) => Promise<EnvironmentReview>;
  confirmPublication: (review: EnvironmentReview) => Promise<boolean>;
  publish: (publication: FunctionArgs<typeof endpoints.publish>) => Promise<string>;
  assertDesktopAllowed: () => void;
  readTicket: () => Promise<string>;
  requestConsent: typeof requestDesktopConsent;
}

const defaultPublicationDeps: PublicationDeps = {
  ...defaultShareDeps,
  resolveProject: resolveProjectIdWithConfig,
  identity,
  review: (target) => getApi().withClient((c) => c.mutation(endpoints.review, { target })),
  confirmPublication,
  publish: (publication) => getApi().withClient((c) => c.mutation(endpoints.publish, publication)),
  assertDesktopAllowed: () => assertDesktopAllowed(),
  readTicket: () => readTicket(),
  requestConsent: requestDesktopConsent,
};

async function publish(
  flags: DesktopFlags,
  resolveTarget: () => Promise<ShareTarget>,
  deps: PublicationDeps,
) {
  // With --json the mode is review or desktop, and neither has a terminal to ask at.
  const json = !!flags.json;
  let mode: ReturnType<typeof desktopMode>;
  let ticket = "";

  await localAction(
    async () => {
      const target = await resolveTarget();
      const shareId = "shareId" in target ? target.shareId : undefined;
      const owner = await deps.identity();
      const review = await deps.review(target);
      const { descriptor } = review;
      if (
        "email" in target &&
        (descriptor.projectId !== target.projectId ||
          descriptor.environment.toLowerCase() !== target.environment.toLowerCase() ||
          descriptor.recipientEmail.toLowerCase() !== target.email.trim().toLowerCase())
      )
        throw new EnvironmentShareError("Relic returned a different share target.");

      if (mode === "review") {
        await checkPublicationReview(review, owner.id);
        return printJson({ action: environmentShareAction(review, shareId ?? null) });
      }

      const confirmInDesktop = async (checked: EnvironmentReview) => {
        await deps.requestConsent(environmentShareAction(checked, shareId ?? null), ticket);
        return true;
      };
      const envelope = await preparePublication(
        review,
        owner.id,
        mode === "desktop" ? confirmInDesktop : deps.confirmPublication,
        owner.unlock,
      );
      const id = await deps.publish({ ...envelope, shareId });
      if (mode === "desktop") {
        return printJson({
          id,
          revision: descriptor.revision,
          projectId: descriptor.projectId,
          environment: descriptor.environment,
          recipient: descriptor.recipientEmail,
          recipientFingerprint: descriptor.recipientFingerprint,
          keyCount: review.entries.length,
        });
      }
      ui.out.ok(`Published revision ${descriptor.revision}. Share ID: ${id}`);
    },
    {
      needsTerminal: !json,
      json,
      prepare: async () => {
        mode = desktopMode(flags);
        if (mode !== "desktop") return;
        deps.assertDesktopAllowed();
        ticket = await deps.readTicket();
      },
    },
    deps,
  );
}

export async function envShare(
  email: string,
  options: DesktopFlags & { project?: string; environment: string },
  deps: PublicationDeps = defaultPublicationDeps,
): Promise<void> {
  await publish(
    options,
    async () => {
      const id = await deps.resolveProject(options.project);
      if (!id) throw new EnvironmentShareError(PROJECT_ID_REQUIRED_MESSAGE, "no_config");
      return { projectId: id as Id<"project">, environment: options.environment, email };
    },
    deps,
  );
}

export async function envRefresh(
  shareId: ShareId,
  options: DesktopFlags = {},
  deps: PublicationDeps = defaultPublicationDeps,
): Promise<void> {
  await publish(options, async () => ({ shareId }), deps);
}

type ShareRow = Pick<
  EnvironmentPage["items"][number],
  "id" | "project" | "environment" | "otherParty" | "revision" | "keyCount"
>;

function renderShareTable(party: "FROM" | "TO", rows: ShareRow[], to: ui.Printer): void {
  to.table(
    [
      { header: "ID" },
      { header: "PROJECT" },
      { header: "ENVIRONMENT" },
      { header: party },
      { header: "REVISION", align: "right" },
      { header: "KEYS", align: "right" },
    ],
    rows.map((row) => [
      row.id,
      row.project ?? "—",
      row.environment ?? "—",
      row.otherParty ?? "—",
      `v${row.revision}`,
      String(row.keyCount),
    ]),
  );
}

export function renderShares(
  { fingerprint, received, sent }: { fingerprint: string; received: ShareRow[]; sent: ShareRow[] },
  to: ui.Printer = ui.out,
): void {
  to.kv([["Your key", formatFingerprint(fingerprint)]]);
  to.blank();
  to.title("Received");
  if (received.length > 0) renderShareTable("FROM", received, to);
  else to.hint("Nobody has shared an environment with you");
  to.blank();
  to.title("Sent");
  if (sent.length > 0) renderShareTable("TO", sent, to);
  else to.hint("You haven't shared an environment");
}

async function listShares(json: boolean) {
  const owner = await identity();
  const fingerprint = await fingerprintPublicKey(owner.publicKey);
  const read = async (sent: boolean) => {
    const rows: EnvironmentPage["items"] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: EnvironmentPage = await getApi().withClient((c) =>
        c.query(endpoints.list, { sent, cursor }),
      );
      rows.push(...page.items);
      cursor = page.cursor;
      if (cursor !== null) {
        if (seen.has(cursor))
          throw new EnvironmentShareError("Repeated page while loading shares.");
        seen.add(cursor);
      }
    } while (cursor !== null);
    return rows;
  };
  const [received, sent] = await Promise.all([read(false), read(true)]);
  if (json) return printJson({ fingerprint, received, sent });
  renderShares({ fingerprint, received, sent });
}

async function useShare(
  shareId: ShareId,
  command: string[],
  options: { folder?: string; profile?: string },
) {
  if (options.folder !== undefined && options.profile !== undefined) {
    throw new EnvironmentShareError("Choose either --folder or --profile.");
  }
  if (!command.length || !commandExists(command[0]!, process.env.PATH)) {
    throw new EnvironmentShareError("Command not found.");
  }
  const user = await identity();
  const delivery = await getApi().withClient((c) => c.mutation(endpoints.resolve, { shareId }));
  const { descriptor } = delivery;
  const profile =
    options.profile === undefined
      ? undefined
      : await readProfile({
          project: descriptor.projectId,
          profile: options.profile,
          environment: descriptor.environment,
        });
  const secrets = await openPublication(delivery, user, user.unlock, {
    profile,
    folder: options.folder,
  });
  ui.out.kv([
    ["Shared by", toTerminalText(descriptor.ownerEmail)],
    ["Project", descriptor.projectId],
    ["Environment", toTerminalText(descriptor.environment)],
    ["Revision", `v${descriptor.revision}`],
    ["Selected", Object.keys(secrets).join(", ")],
  ]);
  const confirmed = await p.confirm({
    message: "Run your command with these shared values? Only use shares from a trusted owner.",
    initialValue: false,
  });
  if (confirmed !== true) throw new EnvironmentShareError("Cancelled. Nothing was run.");
  await exitWithTelemetry(await runWithEnv(command, secrets));
}

export interface EnvRevokeOptions {
  yes?: boolean;
  json?: boolean;
}

export async function envRevoke(
  shareId: ShareId,
  options: EnvRevokeOptions = {},
  deps: ShareCommandDeps = defaultShareDeps,
): Promise<void> {
  const { yes = false, json = false } = options;
  if (json && !yes) {
    printJsonError(
      "invalid_option",
      "Confirmation required. Re-run with --yes (--json cannot show the confirmation prompt).",
    );
    await deps.exit(1);
    return;
  }
  await localAction(
    async () => {
      if (!yes && !(await deps.confirm(`Remove environment share ${toTerminalText(shareId)}?`))) {
        throw new EnvironmentShareError("Cancelled. Nothing was removed.");
      }
      await deps.revoke(shareId);
      if (json) return printJson({ id: shareId, revoked: true });
      ui.out.ok("Share removed. Rotate any credentials that must stop working at the provider.");
    },
    { needsTerminal: !yes, json },
    deps,
  );
}

function withDesktopOptions(command: Command): Command {
  return command
    .option(
      "--review",
      "For Relic Desktop: print what there is to review and change nothing (needs --json)",
    )
    .option(
      "--desktop",
      "For Relic Desktop: confirm in the app instead of the terminal (needs --stdin and --json)",
    )
    .option("--stdin", "Read the one-time ticket from stdin")
    .option("--json", "Print the result as JSON");
}

export function registerEnvironmentShareCommands(env: Command) {
  const share = env
    .command("share")
    .description("Publish a read-only copy of one environment to a verified user")
    .argument("<email>", "Recipient email")
    .requiredOption("-e, --environment <name>", "Environment including all folders")
    .option("-p, --project <id>", "Project ID");
  withDesktopOptions(share).action(
    (email: string, options: DesktopFlags & { project?: string; environment: string }) =>
      envShare(email, options),
  );

  const refresh = env
    .command("refresh")
    .description("Review and republish an environment share after changes")
    .argument("<id>", "Share ID");
  withDesktopOptions(refresh).action((shareId: ShareId, options: DesktopFlags) =>
    envRefresh(shareId, options),
  );

  env
    .command("shares")
    .description("List sent and received publications and your key fingerprint")
    .option("--json", "Print metadata only as JSON")
    .action(({ json }: { json?: boolean }) =>
      localAction(() => listShares(!!json), { needsTerminal: false, json: !!json }),
    );

  env
    .command("use")
    .description("Run with a received environment share")
    .argument("<id>", "Share ID")
    .argument("<command...>", "Command after --")
    .option("-f, --folder <name>", "Select one folder (default: root)")
    .option("--profile <name>", "Select a profile from the same project and environment")
    .action((id: ShareId, command: string[], options: { folder?: string; profile?: string }) =>
      localAction(() => useShare(id, command, options)),
    );

  env
    .command("revoke")
    .description("Revoke or leave an environment share")
    .argument("<id>", "Share ID")
    .option("-y, --yes", "Skip the confirmation prompt")
    .option("--json", "Output machine-readable JSON")
    .action((shareId: ShareId, options: EnvRevokeOptions) => envRevoke(shareId, options));
}
