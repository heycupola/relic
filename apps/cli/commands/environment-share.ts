import * as p from "@clack/prompts";
import { getPasswordFromStorage } from "@repo/auth";
import { api, type Id } from "@repo/backend";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import type { Command } from "commander";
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
  type EnvironmentPage,
  type EnvironmentReview,
  EnvironmentShareError,
  openPublication,
  preparePublication,
  sourcePath,
} from "../lib/environment-share";
import { printJson, printJsonError } from "../lib/json";
import { ProfileError, readProfile } from "../lib/profiles";
import { exitWithTelemetry } from "../lib/telemetry";
import { commandExists, getAuthMode, isCiEnvironment, runWithEnv } from "./run";

type ShareId = Id<"environmentShare">;
type ShareTarget =
  | { projectId: Id<"project">; environment: string; email: string }
  | { shareId: ShareId };
const endpoints = api.environmentShare;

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

async function localAction(action: () => Promise<void>, list = false, json = false) {
  try {
    if (getAuthMode() !== "session" || isCiEnvironment()) {
      throw new EnvironmentShareError("Environment sharing requires your own login outside CI.");
    }
    if (!list && (!process.stdout.isTTY || !process.stdin.isTTY)) {
      throw new EnvironmentShareError("A terminal is required to review this action.");
    }
    if (!(await hasActiveSession())) throw new EnvironmentShareError(NOT_LOGGED_IN_MESSAGE);
    await action();
  } catch (err) {
    const server = parseConvexError(err);
    const message =
      err instanceof EnvironmentShareError || err instanceof ProfileError
        ? err.message
        : server.code
          ? server.message
          : "Environment share failed. Check the selection, login and encryption keys.";
    if (json) printJsonError("failed", toTerminalText(message));
    else console.error(toTerminalText(message));
    await exitWithTelemetry(1);
  }
}

async function confirmPublication(review: EnvironmentReview) {
  const { descriptor, entries } = review;
  console.log(
    `\n${toTerminalText(review.projectName)} / ${toTerminalText(descriptor.environment)}`,
  );
  console.log(`Recipient: ${toTerminalText(descriptor.recipientEmail)}`);
  console.log(`Fingerprint: ${formatFingerprint(descriptor.recipientFingerprint)}`);
  console.log("Verify this fingerprint with the recipient using `relic env shares`.");
  console.log(`\nAll ${entries.length} keys in this environment, including folders:`);
  for (const entry of entries) console.log(`  ${toTerminalText(sourcePath(entry))}`);
  console.log("\nThis read-only share has no expiry. Already delivered values cannot be recalled.");
  const answer = await p.text({ message: "Type the recipient's email to publish this revision" });
  return (
    typeof answer === "string" &&
    answer.trim().toLowerCase() === descriptor.recipientEmail.toLowerCase()
  );
}

async function publish(target: ShareTarget) {
  const client = getApi();
  const owner = await identity();
  const review = await client.withClient((c) => c.mutation(endpoints.review, { target }));
  const { descriptor } = review;
  if (
    "email" in target &&
    (descriptor.projectId !== target.projectId ||
      descriptor.environment.toLowerCase() !== target.environment.toLowerCase() ||
      descriptor.recipientEmail.toLowerCase() !== target.email.trim().toLowerCase())
  )
    throw new EnvironmentShareError("Relic returned a different share target.");

  const envelope = await preparePublication(review, owner.id, confirmPublication, owner.unlock);
  const id = await client.withClient((c) =>
    c.mutation(endpoints.publish, {
      ...envelope,
      shareId: "shareId" in target ? target.shareId : undefined,
    }),
  );
  console.log(`Published revision ${descriptor.revision}. Share ID: ${id}`);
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
  console.log(`Your key: ${formatFingerprint(fingerprint)}`);
  for (const [label, rows] of [
    ["Received", received],
    ["Sent", sent],
  ] as const) {
    console.log(`\n${label} (${rows.length})`);
    for (const row of rows) {
      console.log(
        toTerminalText(
          `  ${row.id}  ${row.project ?? "—"} / ${row.environment ?? "—"}  ${row.otherParty ?? "—"}  v${row.revision} · ${row.keyCount} keys`,
        ),
      );
    }
  }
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
  console.log(`Shared by ${toTerminalText(descriptor.ownerEmail)}`);
  console.log(
    `Project ${descriptor.projectId} / ${toTerminalText(descriptor.environment)} · v${descriptor.revision}`,
  );
  console.log(`Selected: ${Object.keys(secrets).join(", ")}`);
  const confirmed = await p.confirm({
    message: "Run your command with these shared values? Only use shares from a trusted owner.",
    initialValue: false,
  });
  if (confirmed !== true) throw new EnvironmentShareError("Cancelled.");
  await exitWithTelemetry(await runWithEnv(command, secrets));
}

export function registerEnvironmentShareCommands(env: Command) {
  env
    .command("share")
    .description("Publish a read-only copy of one environment to a verified user")
    .argument("<email>", "Recipient email")
    .requiredOption("-e, --environment <name>", "Environment including all folders")
    .option("-p, --project <id>", "Project ID")
    .action((email: string, options: { project?: string; environment: string }) =>
      localAction(async () => {
        const id = await resolveProjectIdWithConfig(options.project);
        if (!id) throw new EnvironmentShareError(PROJECT_ID_REQUIRED_MESSAGE);
        await publish({ projectId: id as Id<"project">, environment: options.environment, email });
      }),
    );

  env
    .command("refresh")
    .description("Review and republish an environment share after changes")
    .argument("<id>", "Share ID")
    .action((shareId: ShareId) => localAction(() => publish({ shareId })));

  env
    .command("shares")
    .description("List sent and received publications and your key fingerprint")
    .option("--json", "Print metadata only as JSON")
    .action(({ json }: { json?: boolean }) => localAction(() => listShares(!!json), true, !!json));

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
    .action((shareId: ShareId) =>
      localAction(async () => {
        const confirmed = await p.confirm({
          message: `Remove environment share ${toTerminalText(shareId)}?`,
          initialValue: false,
        });
        if (confirmed !== true) throw new EnvironmentShareError("Cancelled.");
        await getApi().withClient((c) => c.mutation(endpoints.revoke, { shareId }));
        console.log(
          "Share removed. Rotate any credentials that must stop working at the provider.",
        );
      }),
    );
}
