import { lstat, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { trackEvent } from "@repo/logger";
import type { Command } from "commander";
import type { Folder, ProtectedApi, Secret } from "../lib/api";
import { decryptSecretValue } from "../lib/crypto";
import { toJsonFailure } from "../lib/failure";
import { printJson, printJsonError } from "../lib/json";
import ora from "../lib/spinner";
import type { SecretScope } from "../lib/types";
import * as ui from "../lib/ui";
import {
  createSecretsDeps,
  parseScope,
  requireProjectId,
  requireSession,
  resolveTarget,
  SecretsCommandError,
  type SecretsDeps,
  toSecretsFailure,
} from "./secrets";

export interface ExportOptions {
  environment: string;
  folder?: string;
  scope?: string;
  project?: string;
  output?: string;
  grant?: string;
  format?: string;
  json?: boolean;
  yes?: boolean;
}

type ExportFormat = "env" | "json";

export interface ExportedSecret {
  key: string;
  value: string;
  type: Secret["valueType"];
  scope: SecretScope;
  folder: string | null;
}

export interface ExportFiles {
  exists(path: string): Promise<boolean>;
  /**
   * Removes what is at the path and creates the file, readable only by the current user. The
   * content is never in another file, and a failed write leaves no part of it.
   */
  writePrivate(path: string, content: string): Promise<void>;
}

export interface ExportDeps extends SecretsDeps {
  files: ExportFiles;
}

const files: ExportFiles = {
  exists: async (path) => {
    try {
      await lstat(path);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw err;
    }
  },
  writePrivate: async (path, content) => {
    // A file that exists would keep its mode, and a link would be followed.
    await rm(path, { force: true });
    try {
      await writeFile(path, content, { mode: 0o600, flag: "wx" });
    } catch (err) {
      // With EEXIST the file at the path is someone else's.
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") await rm(path, { force: true });
      throw err;
    }
  },
};

export function createExportDeps(): ExportDeps {
  return { ...createSecretsDeps(), files };
}

const ESCAPES: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

function quoteDotenv(value: string): string {
  return `"${value.replace(/[\\"\n\r\t]/g, (char) => ESCAPES[char] ?? char)}"`;
}

/** Writes values the way `relic import` reads them, with a comment above each folder. */
export function formatDotenv(secrets: readonly ExportedSecret[]): string {
  const lines: string[] = [];
  let folder: string | null = null;
  for (const secret of secrets) {
    if (secret.folder !== folder) {
      if (lines.length > 0) lines.push("");
      lines.push(`# Folder: ${(secret.folder ?? "").replace(/[\r\n]+/g, " ")}`);
      folder = secret.folder;
    }
    lines.push(`${secret.key}=${quoteDotenv(secret.value)}`);
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

function repeatedKeys(secrets: readonly ExportedSecret[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { key } of secrets) {
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return [...repeated].sort();
}

function parseFormat(format?: string): ExportFormat | undefined {
  if (format === undefined) return undefined;
  const normalized = format.toLowerCase();
  if (normalized !== "env" && normalized !== "json") {
    throw new SecretsCommandError("--format must be: env or json", "invalid_option");
  }
  return normalized;
}

async function fetchSecrets(
  api: ProtectedApi,
  deps: ExportDeps,
  args: {
    projectId: string;
    environmentId: string;
    locations: Array<Folder | undefined>;
    scope?: SecretScope;
    grant?: string;
  },
): Promise<ExportedSecret[]> {
  const user = await api.getFullUser();
  const exported: ExportedSecret[] = [];
  let projectKey: CryptoKey | undefined;

  for (const folder of args.locations) {
    const result = await api.exportSecrets({
      projectId: args.projectId,
      environmentId: args.environmentId,
      folderId: folder?.id,
      scope: args.scope,
      ...(args.grant === undefined ? {} : { authorizationId: args.grant }),
    });
    if (result.secrets.length === 0) continue;

    projectKey ??= await deps.unlockProjectKey(result.encryptedProjectKey, user);
    const entries: ExportedSecret[] = [];
    for (const secret of result.secrets) {
      let value: string;
      try {
        value = await decryptSecretValue(projectKey, secret.encryptedValue, secret);
      } catch {
        throw new SecretsCommandError(`Failed to decrypt "${secret.key}". Nothing was exported.`);
      }
      entries.push({
        key: secret.key,
        value,
        type: secret.valueType,
        scope: secret.scope,
        folder: folder?.name ?? null,
      });
    }
    exported.push(...entries.sort((a, b) => a.key.localeCompare(b.key)));
  }
  return exported;
}

export async function exportCommand(
  options: ExportOptions,
  deps: ExportDeps = createExportDeps(),
): Promise<void> {
  const json = !!options.json;
  // Alone, --json is the file format. Only with --format does it ask for a result document.
  const printsResult = json && options.format !== undefined;
  const spinner = ora({ text: "Checking authentication...", isSilent: json }).start();
  try {
    const scope = parseScope(options.scope);
    const format = parseFormat(options.format) ?? (json ? "json" : "env");
    const path = options.output === undefined ? undefined : resolve(options.output);
    if (printsResult && path === undefined) {
      throw new SecretsCommandError(
        "With --format, --json prints the result and needs --output <file>.",
        "invalid_option",
      );
    }
    await requireSession(deps);
    const projectId = await requireProjectId(deps, options.project);
    const api = deps.api();

    spinner.text = "Loading environment...";
    const target = await resolveTarget(api, projectId, options);

    const question =
      path === undefined
        ? deps.terminal.stdoutIsTTY
          ? `Print every secret value in ${target.location} to this terminal?`
          : undefined
        : (await deps.files.exists(path))
          ? `Replace ${options.output}?`
          : undefined;
    if (question && !options.yes) {
      spinner.stop();
      if (printsResult || !deps.terminal.stdinIsTTY) {
        throw new SecretsCommandError(
          "Confirmation required. Re-run with --yes in non-interactive shells.",
          "invalid_option",
        );
      }
      if (!(await deps.terminal.confirm(question))) {
        ui.err.note("Cancelled. Nothing was exported.");
        return;
      }
    }

    // A grant covers one location, so a protected environment is exported one location at a time.
    const oneLocation =
      target.folder !== undefined ||
      target.environment.isProtected === true ||
      options.grant !== undefined;
    const locations = oneLocation ? [target.folder] : [undefined, ...target.data.folders];

    spinner.start("Decrypting on this device...");
    const secrets = await fetchSecrets(api, deps, {
      projectId,
      environmentId: target.environment.id,
      locations,
      scope,
      grant: options.grant,
    });
    spinner.stop();

    const warnings: string[] = [];
    if (oneLocation && !target.folder && target.data.folders.length > 0) {
      warnings.push(
        "Folders were not exported. In a protected environment, export each folder with --folder.",
      );
    }
    const repeated = format === "json" ? [] : repeatedKeys(secrets);
    if (repeated.length > 0) {
      warnings.push(
        `These keys appear more than once, and most tools keep only the last: ${repeated.join(", ")}. Use --folder or --format json to keep them apart.`,
      );
    }

    if (!printsResult) {
      for (const warning of warnings) ui.err.warn(warning);
    }

    if (path !== undefined) {
      const content =
        format === "json" ? `${JSON.stringify(secrets, null, 2)}\n` : formatDotenv(secrets);
      await deps.files.writePrivate(path, content);
      if (printsResult) {
        printJson({
          status: "exported",
          projectId,
          environment: target.environment.name,
          folder: target.folder?.name ?? null,
          format,
          output: path,
          count: secrets.length,
          warnings,
        });
      } else {
        ui.err.ok(
          `Exported ${ui.plural(secrets.length, "secret")} from "${target.location}" to "${options.output}"`,
        );
        ui.err.detail("The file is not encrypted. Delete it when you no longer need it.");
      }
    } else if (format === "json") {
      printJson(secrets);
    } else {
      if (secrets.length === 0) ui.err.note(`No secrets in "${target.location}"`);
      process.stdout.write(formatDotenv(secrets));
    }

    trackEvent("cli_command_executed", {
      command: "export",
      count: secrets.length,
      json: format === "json",
      file: path !== undefined,
    });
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

export function registerExportCommand(program: Command): void {
  program
    .command("export")
    .description("Decrypt an environment and write it as a .env file or JSON")
    .requiredOption("-e, --environment <name>", "Environment name (required)")
    .option("-f, --folder <name>", "Export one folder (default: the environment and its folders)")
    .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
    .option(
      "-p, --project <id>",
      "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)",
    )
    .option("-o, --output <file>", "Write to a file only you can read, instead of stdout")
    .option("--grant <id>", "Use a specific approved access grant for a protected environment")
    .option("--format <format>", "File format: env or json (default: env)")
    .option("--json", "With --format, print the result as JSON. Alone, the same as --format json")
    .option("-y, --yes", "Skip the prompts before printing to a terminal or replacing a file")
    .action((options: ExportOptions) => exportCommand(options));
}
