import {
  initLogger,
  pendingTelemetryNotice,
  saveTelemetryPreference,
  TELEMETRY_TURNED_OFF_NOTICE,
} from "@repo/logger";
import { setAgentPassStore } from "@repo/tui/utils/agentPasses";
import { setPolicySuggestionLoader } from "@repo/tui/utils/policySuggestion";
import { Command, CommanderError, Option } from "commander";
import { registerAccessCommands } from "./commands/access";
import { registerAgentCommands } from "./commands/agent";
import { passStoreForTui } from "./commands/agent-pass";
import { suggestForTui } from "./commands/agent-suggest";
import { registerBrowserCommands } from "./commands/browser";
import check, { type CheckOptions } from "./commands/check";
import { registerConnectCommands } from "./commands/connect";
import { registerDevCommands } from "./commands/dev";
import { registerDeviceCommands } from "./commands/device";
import { registerEnvCommands } from "./commands/env";
import { registerEnvironmentCommands } from "./commands/environment";
import { registerExportCommand } from "./commands/export";
import { registerFolderCommands } from "./commands/folder";
import { type GuardScanOptions, guardInstall, guardScan, guardUninstall } from "./commands/guard";
import { history, rollback } from "./commands/history";
import importSecrets, { type ImportOptions } from "./commands/import";
import init from "./commands/init";
import { registerLimitsCommand } from "./commands/limits";
import login, { type LoginOptions } from "./commands/login";
import logout, { type LogoutOptions } from "./commands/logout";
import { registerMemberCommands } from "./commands/member";
import { registerPasswordCommands } from "./commands/password";
import { registerPolicyCommands } from "./commands/policy";
import { registerProfileCommands } from "./commands/profile";
import { registerOrgCommands } from "./commands/org";
import { registerProjectCommands } from "./commands/project";
import projects, { type ProjectsOptions } from "./commands/projects";
import push from "./commands/push";
import { registerRecoveryCommands } from "./commands/recovery";
import rotate, { type RotateCommandOptions } from "./commands/rotate";
import { rotationClear, rotationSet, rotationStatus } from "./commands/rotation";
import run from "./commands/run";
import {
  type ScanGithubOptions,
  type ScanLogsOptions,
  scanAgents,
  scanGithub,
  scanLogs,
} from "./commands/scan";
import { registerSecretsCommands } from "./commands/secrets";
import {
  type ServiceAccountCreateOptions,
  type ServiceAccountRevokeOptions,
  serviceAccountCreate,
  serviceAccountList,
  serviceAccountRevoke,
} from "./commands/service-account";
import shell from "./commands/shell";
import {
  isTelemetryChoice,
  isTelemetryStatusJson,
  telemetryDisable,
  telemetryEnable,
  type TelemetryOptions,
  telemetryStatus,
} from "./commands/telemetry";
import { registerThemeCommand } from "./commands/theme";
import { registerTimelineCommands } from "./commands/timeline";
import { registerUsageCommands } from "./commands/usage";
import { registerUnlockCommand } from "./commands/unlock";
import upgrade from "./commands/upgrade";
import { registerVaultCommands } from "./commands/vault";
import whoami, { type WhoamiOptions } from "./commands/whoami";
import { type LaunchFlags, resolveLaunchFlags } from "./lib/delivery";
import {
  createHelpFormatter,
  firstRunText,
  helpColors,
  parseErrorMessage,
  telemetryNoticeText,
  wantsJson,
} from "./lib/help";
import { printJsonError } from "./lib/json";
import { registerPasswordPrompt } from "./lib/password-prompt";
import { ProfileError } from "./lib/profiles";
import type { PushOptions } from "./lib/push/types";
import * as ui from "./lib/ui";
import type { McpOptions } from "./mcp/agent";
import { APPROVAL_MODES, DEFAULT_APPROVAL_MODE } from "./mcp/approval";
import pkg from "./package.json";

// Chrome owns stdout on this path. Do not initialize the interactive CLI or its telemetry.
if (process.argv[2] === "browser-host") {
  const { runBrowserHost } = await import("./commands/browser-host");
  await runBrowserHost(process.argv.slice(3));
  process.exit(process.exitCode ?? 0);
}

// Fill has its own manifest, origin allowlist and per-use native confirmation.
if (process.argv[2] === "browser-fill") {
  const { runBrowserFill } = await import("./commands/browser-fill");
  await runBrowserFill(process.argv.slice(3));
  process.exit(process.exitCode ?? 0);
}

await initLogger();

const argv = process.argv.slice(2);
// `telemetry status --json` only reads the setting, so it leaves the notice to the next run.
const notice = isTelemetryStatusJson(argv) ? null : pendingTelemetryNotice();
if (notice === "first-run") {
  process.stderr.write(firstRunText(pkg));
  saveTelemetryPreference(true);
} else if (notice === "turned-off" && !isTelemetryChoice(argv)) {
  // `telemetry enable` and `telemetry disable` say what the setting is now, so the notice that
  // it is off would only contradict them.
  process.stderr.write(telemetryNoticeText(TELEMETRY_TURNED_OFF_NOTICE));
  saveTelemetryPreference(false);
}

const COMMAND_GROUPS = [
  {
    label: "Auth",
    commands: ["login", "logout", "whoami", "limits", "unlock", "device", "password", "recovery"],
  },
  {
    label: "Projects",
    commands: [
      "projects",
      "project",
      "environment",
      "folder",
      "member",
      "org",
      "init",
      "dev",
      "profile",
      "where",
      "env",
    ],
  },
  {
    label: "Credentials",
    commands: ["vault", "connect", "access", "service-account", "browser"],
  },
  {
    label: "Secrets",
    commands: [
      "run",
      "shell",
      "import",
      "export",
      "push",
      "check",
      "guard",
      "scan",
      "secrets",
      "history",
      "rollback",
      "timeline",
      "rotation",
      "rotate",
      "usage",
    ],
  },
  {
    label: "Tools",
    commands: ["mcp", "agent", "policy", "theme", "telemetry", "version", "upgrade"],
  },
];

const EXAMPLES = [
  "relic login",
  "relic init",
  "relic dev",
  "relic run -e development --profile api -- bun dev",
  "relic run -e production -- npm start",
  "relic shell -e development",
  "relic push -e production --target vercel --dry-run",
  "relic check -e production --scan",
  "relic mcp --mode check",
];

async function loadTui() {
  try {
    const tuiEntry = new URL("../../packages/tui/index.tsx", import.meta.url).href;
    await import(tuiEntry);
  } catch {
    ui.err.fail(
      "The terminal UI is not available in standalone binary installations. Run `relic --help` to see the commands.",
    );
    process.exit(1);
  }
}

const program = new Command()
  .name("relic")
  .description(pkg.description)
  .version(pkg.version, "-V, --version", "Show the version")
  .helpOption("-h, --help", "Show help")
  // Gives the `help` command of every group its description, without adding one to the root.
  .helpCommand("help [command]", "Show help for a command")
  .helpCommand(false)
  .enablePositionalOptions()
  .exitOverride()
  .configureHelp({
    formatHelp: createHelpFormatter({
      version: pkg.version,
      description: pkg.description,
      groups: COMMAND_GROUPS,
      examples: EXAMPLES,
      docs: "https://docs.withrelic.com",
    }),
  })
  .configureOutput({
    ...helpColors,
    outputError: () => {
      /* suppressed */
    },
  })
  .action(async () => {
    process.env._RELIC_FROM_CLI = "true";
    process.env._RELIC_VERSION = pkg.version;
    setPolicySuggestionLoader((projectId) => suggestForTui(projectId));
    setAgentPassStore(passStoreForTui);
    await loadTui();
  });

program
  .command("login")
  .description("Authenticate with Relic")
  .option("--json", "Output machine-readable JSON and open no browser")
  .action((options: LoginOptions) => login(options));
program
  .command("logout")
  .description("Clear authentication")
  .option("--clear-receipts", "Also remove your local deployment receipts")
  .option("--json", "Output machine-readable JSON")
  .action((options: LogoutOptions) => logout(options));
program
  .command("whoami")
  .description("Show current user")
  .option("--json", "Output machine-readable JSON")
  .action((options: WhoamiOptions) => whoami(options));
program
  .command("projects")
  .description("List all projects")
  .option("--json", "Output machine-readable JSON")
  .option("-p, --project <id>", "Only show this project")
  .action((options: ProjectsOptions) => projects(options));
program.command("init").description("Initialize Relic for the current project").action(init);
registerProfileCommands(program);
registerUsageCommands(program);
registerProjectCommands(program);
registerEnvironmentCommands(program);
registerFolderCommands(program);
registerVaultCommands(program);
registerConnectCommands(program);
registerAccessCommands(program);
registerBrowserCommands(program);
registerEnvCommands(program);
registerTimelineCommands(program);
registerDevCommands(program);
registerMemberCommands(program);
registerOrgCommands(program);
registerUnlockCommand(program);
registerDeviceCommands(program);
registerPasswordCommands(program);
registerRecoveryCommands(program);
registerLimitsCommand(program);
registerAgentCommands(program);
registerPolicyCommands(program);
registerThemeCommand(program);

const telemetryCmd = program
  .command("telemetry")
  .description("Manage anonymous usage data collection");
telemetryCmd
  .command("status")
  .description("Show telemetry status")
  .option("--json", "Output machine-readable JSON")
  .action((options: TelemetryOptions) => telemetryStatus(options));
telemetryCmd
  .command("enable")
  .description("Enable telemetry")
  .option("--json", "Output machine-readable JSON")
  .action((options: TelemetryOptions) => telemetryEnable(options));
telemetryCmd
  .command("disable")
  .description("Disable telemetry")
  .option("--json", "Output machine-readable JSON")
  .action((options: TelemetryOptions) => telemetryDisable(options));

const saCmd = program.command("service-account").description("Manage service accounts for CI/CD");

saCmd
  .command("create")
  .description("Create a service account for a project")
  .requiredOption("-n, --name <name>", "Service account name")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--expires-in <days>", "Expiration in days (optional, max 365)")
  .option("--github <org/repo>", "Enable OIDC for GitHub Actions (e.g. myorg/myrepo)")
  .option("--gitlab <group/project>", "Enable OIDC for GitLab CI (e.g. mygroup/myproject)")
  .option("--branch <name>", "Branch restriction for OIDC (default: * for all branches)")
  .option("--oidc-issuer <url>", "OIDC issuer URL (advanced, prefer --github or --gitlab)")
  .option("--oidc-subject <pattern>", "OIDC subject pattern (advanced)")
  .option("--oidc-audience <aud>", "OIDC audience (default: relic)")
  .option("--json", "Output machine-readable JSON")
  .action((options: ServiceAccountCreateOptions) => serviceAccountCreate(options));

saCmd
  .command("list")
  .description("List service accounts for a project")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Output machine-readable JSON")
  .action((options: { project?: string; json?: boolean }) => serviceAccountList(options));

saCmd
  .command("revoke")
  .description("Revoke a service account")
  .option("-n, --name <name>", "Service account name to revoke")
  .option("--id <id>", "Service account ID to revoke (use when several share a name)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Output machine-readable JSON")
  .action((options: ServiceAccountRevokeOptions) => serviceAccountRevoke(options));

const rotationCmd = program
  .command("rotation")
  .description("Track secret value age and rotation policies");

rotationCmd
  .command("status")
  .description("Show secret ages and rotation status")
  .option("-e, --environment <name>", "Environment name (optional, defaults to all)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Output as JSON")
  .option("--fail-on-overdue", "Exit with code 1 when any secret is overdue")
  .action(
    (options: {
      environment?: string;
      project?: string;
      json?: boolean;
      failOnOverdue?: boolean;
    }) => {
      rotationStatus(options);
    },
  );

rotationCmd
  .command("set")
  .description("Set a rotation policy for a secret, or for an environment when KEY is omitted")
  .argument("[key]", "Secret key (omit to set the environment policy)")
  .requiredOption("--every <days>", "Rotation interval in days")
  .option("-e, --environment <name>", "Environment name (required)")
  .option("-f, --folder <name>", "Folder name (optional, only with KEY)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Output as JSON")
  .action(
    (
      key: string | undefined,
      options: {
        every: string;
        environment?: string;
        folder?: string;
        project?: string;
        json?: boolean;
      },
    ) => {
      rotationSet(key, options);
    },
  );

rotationCmd
  .command("clear")
  .description("Clear a rotation policy for a secret, or for an environment when KEY is omitted")
  .argument("[key]", "Secret key (omit to clear the environment policy)")
  .option("-e, --environment <name>", "Environment name (required)")
  .option("-f, --folder <name>", "Folder name (optional, only with KEY)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Output as JSON")
  .action(
    (
      key: string | undefined,
      options: { environment?: string; folder?: string; project?: string; json?: boolean },
    ) => {
      rotationClear(key, options);
    },
  );

program
  .command("rotate")
  .description("Create a new credential at its provider and replace the stored secret")
  .argument("<key>", "Secret key to rotate")
  .requiredOption("--provider <name>", "Provider: stripe, aws, or postgres")
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--push", "Push to [push] targets in relic.toml after saving the new version")
  .option(
    "--push-target <target>",
    "Push to this target after saving (repeatable or comma separated)",
    (value: string, previous: string[] = []) => [...previous, value],
  )
  .option("-y, --yes", "Confirm revoking the old credential without prompting (required in CI)")
  .option("--stripe-key-name <name>", "Stripe key name (defaults to relic-<key>)")
  .option("--stripe-key-id <id>", "Existing Stripe API key ID to revoke")
  .option("--stripe-permissions <list>", "Comma-separated Stripe permissions for the new key")
  .option("--stripe-context <account-id>", "Stripe account ID for the Stripe-Context header")
  .option("--aws-user-name <name>", "IAM user name (defaults to the caller)")
  .option(
    "--aws-region <region>",
    "AWS signing region for custom endpoints (global IAM uses us-east-1)",
  )
  .option("--postgres-role <role>", "PostgreSQL role name (defaults to the user in the secret URL)")
  .action((key: string, options: RotateCommandOptions) => rotate(key, options));

program
  .command("mcp")
  .description("Connect coding agents to Relic over MCP (stdio)")
  .addOption(
    new Option(
      "--mode <mode>",
      "Check key names only, or also review each run and return status only",
    ).choices(["check", "review"]),
  )
  .option("-e, --environment <name>", "Pin agent mode to an environment (default: development)")
  .option("-f, --folder <name>", "Pin agent mode to a folder (default: environment root)")
  .addOption(
    new Option(
      "--approval <policy>",
      `Original tool set only: local approval for runs (default: ${DEFAULT_APPROVAL_MODE})`,
    ).choices([...APPROVAL_MODES]),
  )
  .addHelpText(
    "after",
    `
Start it in a linked project, after \`relic login\`.

Examples:
  $ relic mcp --mode check           Check only the names an agent asks about
  $ relic mcp --mode review -f api   Approve the command and keys before each run

Without --mode, the original tools can list projects and, after you approve
each run, run commands with best-effort output redaction. --approval off skips
the prompt. Configure your client at https://withrelic.com/agents`,
  )
  .action(async (options: McpOptions) => {
    const { startMcpServer, McpSetupError } = await import("./mcp/server");
    try {
      await startMcpServer(options);
    } catch (err) {
      if (!(err instanceof McpSetupError)) throw err;
      ui.err.fail(`Relic MCP: ${err.message}`);
      process.exitCode = 1;
    }
  });

const RUN_HELP = `
Environment:
  By default the command gets only the decrypted secrets plus a minimal set of
  variables from your shell: PATH, HOME, USER, SHELL, TERM, LANG, LC_ALL,
  LC_CTYPE, TMPDIR and TZ. Everything else (e.g. NODE_ENV, CI, GITHUB_*) is
  dropped. Use --inherit-env to pass the full environment through.

  Options after the command name belong to the command, not to relic. Use --
  to separate them explicitly.

Examples:
  $ relic run -e production -- npm start
  $ relic run --profile api -- bun dev
  $ relic run -e development --personal -- bun dev
  $ relic run -e staging -f api -- npm test
  $ relic run -e production --inherit-env -- npm run build

  $ relic run --db-lease <item-id> --ttl 1h -- npm run migrate

Database lease:
  --db-lease <id> uses a personal vault database item with admin rights to
  create a temporary PostgreSQL role. --ttl is required (e.g. 30m, 1h, max 24h).
  The command receives the role's URL as DATABASE_URL. Relic drops the role when
  the command exits and retries missed cleanup on the next lease. Without -e,
  only the lease URL (plus the default system variables) is injected.`;

program
  .command("run")
  .description("Run a command with secrets injected as environment variables")
  .option("-e, --environment <name>", "Environment name (required unless pinned by a profile)")
  .option("--profile <name>", "Inject only the keys mapped by this profile in relic.toml")
  .option("--personal", "Apply private vault links for this development selection")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--grant <id>", "Use a specific approved access grant for a protected environment")
  .option(
    "--inherit-env",
    "Pass the current environment (except RELIC_* variables) to the command; secrets take precedence",
  )
  .option("--db-lease <id>", "Create a temporary PostgreSQL role from this personal vault item")
  .option("--ttl <duration>", "Lifetime of the temporary database role (e.g. 1h, max 24h)")
  .argument("<command...>", "Command to run")
  .passThroughOptions()
  .addHelpText("after", RUN_HELP)
  .action(async (command: string[], options: LaunchFlags) =>
    run(command, await resolveLaunchFlags(options)),
  );

program
  .command("shell")
  .description("Open a subshell with secrets loaded as environment variables")
  .option("-e, --environment <name>", "Environment name (required unless pinned by a profile)")
  .option("--profile <name>", "Inject only the keys mapped by this profile in relic.toml")
  .option("--personal", "Apply private vault links for this development selection")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--grant <id>", "Use a specific approved access grant for a protected environment")
  .option(
    "--inherit-env",
    "Pass the current environment (except RELIC_* variables) to the shell; secrets take precedence",
  )
  .option("--force", "Open a nested shell even if already inside a relic shell")
  .action(async (options: LaunchFlags) => shell(await resolveLaunchFlags(options)));

program
  .command("import")
  .description("Import secrets from a .env file, JSON, or another secrets manager")
  .argument(
    "[source]",
    "Path to a .env or .json file, - for stdin, or doppler, infisical, vercel, 1password (default: .env)",
  )
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("-s, --scope <scope>", "Default scope for imported secrets: client, server, or shared")
  .option("--format <format>", "Input format for files and stdin: env or json")
  .option("--overwrite", "Overwrite existing secrets with imported values")
  .option("--skip-existing", "Keep existing secrets and import only new ones")
  .option("--dry-run", "Show the import plan without importing")
  .option("-y, --yes", "Skip confirmation prompts")
  .option("--delete-source", "Delete the source file after a successful import (asks first)")
  .option("--doppler-project <name>", "Doppler project (doppler source)")
  .option("--doppler-config <name>", "Doppler config (doppler source)")
  .option("--infisical-env <slug>", "Infisical environment slug (infisical source)")
  .option("--infisical-path <path>", "Infisical secret path (infisical source)")
  .option("--infisical-project <id>", "Infisical project ID (infisical source)")
  .option("--vercel-project <idOrName>", "Vercel project ID or name (vercel source)")
  .option("--vercel-team <id>", "Vercel team ID (vercel source)")
  .option("--vercel-target <target>", "production, preview, or development (vercel source)")
  .option("--op-item <item>", "1Password item name or ID (1password source)")
  .option("--op-vault <vault>", "1Password vault (1password source)")
  .option("--json", "Print the result as JSON (needs --dry-run or --yes)")
  .action((source: string | undefined, options: ImportOptions) => importSecrets(source, options));

const collect = (value: string, previous: string[] = []) => [...previous, value];

program
  .command("push")
  .description("Sync an environment's secrets to a deploy platform")
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .option("--profile <name>", "Push only profile outputs; cannot be combined with --prune")
  .option(
    "--record-receipt",
    "Record successful changes by name on this device for `where --deployments`",
  )
  .requiredOption("-t, --target <platform>", "Target platform: vercel, cloudflare, github, fly")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-s, --scope <scopes>", "Scope filter, comma separated: client, server, shared")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--grant <id>", "Use a specific approved access grant for a protected environment")
  .option("--dry-run", "Print the plan (names only) and exit without writing")
  .option("--prune", "Delete platform secrets that are not in Relic")
  .option("-y, --yes", "Skip the confirmation prompt (required in CI and non-interactive shells)")
  .option("--vercel-project <id>", "Vercel project ID or name (defaults to .vercel/project.json)")
  .option("--vercel-team <id>", "Vercel team ID or slug (defaults to .vercel/project.json)")
  .option(
    "--vercel-target <target>",
    "Vercel target: production, preview, development (repeatable or comma separated)",
    collect,
  )
  .option("--worker <name>", "Cloudflare Worker name (defaults to the wrangler config)")
  .option("--wrangler-env <env>", "Wrangler environment (as in wrangler --env)")
  .option("--github-repo <owner/repo>", "GitHub repository (defaults to the current repo)")
  .option("--github-env <name>", "GitHub environment for environment-level secrets")
  .option("--fly-app <name>", "Fly app name (defaults to fly.toml)")
  .option("--fly-stage", "Stage Fly secrets without restarting machines")
  .action((options: PushOptions) => {
    push(options);
  });

program
  .command("check")
  .description("Check that required env keys exist in an environment")
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .option("--profile <name>", "Check profile outputs instead of the environment root")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-s, --scope <scope>", "Scope filter: client, server, or shared (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option(
    "--from <file>",
    "Read required keys from this file instead of .env.example/.sample/.template (repeatable)",
    collect,
    [],
  )
  .option("--scan [paths...]", "Also scan source files for env reads (defaults to project root)")
  .option(
    "--ignore <keys>",
    "Keys to skip, comma-separated, * wildcards allowed (repeatable)",
    collect,
    [],
  )
  .option("--compare <environment>", "Compare key names with another environment")
  .option("--strict", "Also fail on unused keys and differences from --compare")
  .option(
    "--resolve-references",
    "Decrypt values locally and fail on missing or circular secret references",
  )
  .option("--json", "Print the result as JSON")
  .action((options: CheckOptions) => {
    check(options);
  });

const guardCmd = program
  .command("guard")
  .description("Block commits that leak secrets or dotenv files");

guardCmd
  .command("scan")
  .description("Scan files, staged changes, or a commit range for leaked secrets")
  .argument("[paths...]", "Files or directories to scan (default: current directory)")
  .option("--staged", "Scan staged content from the git index")
  .option("--range <rev-range>", "Scan lines added in a commit range (e.g. origin/main..HEAD)")
  .option(
    "-e, --environment <name>",
    "Environment whose values to match (repeatable, default: all)",
    collect,
  )
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--min-length <n>", "Skip secret values shorter than this (default: 8)")
  .option("--no-values", "Only check for dotenv files, skip secret value matching")
  .option("--require-values", "Fail when secret values can't be loaded")
  .option("--json", "Print results as JSON")
  .action((paths: string[], options: GuardScanOptions) => guardScan(paths, options));

guardCmd
  .command("install")
  .description("Add a pre-commit hook that runs relic guard scan --staged")
  .option("-y, --yes", "Edit hook manager config (lefthook.yml) without asking")
  .action((options: { yes?: boolean }) => guardInstall(options));

guardCmd
  .command("uninstall")
  .description("Remove the relic guard pre-commit hook")
  .option("-y, --yes", "Edit hook manager config (lefthook.yml) without asking")
  .action((options: { yes?: boolean }) => guardUninstall(options));

const scanCmd = program
  .command("scan")
  .description("Scan CI logs and GitHub for leaks, or list the secret files an agent can read")
  .helpCommand("help [command]", "Show help for a command")
  .enablePositionalOptions()
  .option("--agents", "List the .env and key files an agent started here can read, without values")
  .option("--json", "With --agents, print the result as JSON")
  .action((options: { agents?: boolean; json?: boolean }) => {
    if (options.agents) return scanAgents(options);
    return scanCmd.help({ error: true });
  });

scanCmd
  .command("logs")
  .description("Scan a log file or stdin for the current environment's secret values")
  .argument("<file>", "Log file to scan, or - to read from stdin")
  .option(
    "-e, --environment <name>",
    "Environment whose values to match (repeatable, default: RELIC_ENVIRONMENT or all)",
    collect,
  )
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--min-length <n>", "Skip secret values shorter than this (default: 8)")
  .option("--json", "Print results as JSON")
  .action((file: string, options: ScanLogsOptions) => scanLogs(file, options));

scanCmd
  .command("github")
  .description("Scan a GitHub repository's commits and Actions logs for leaked secret values")
  .requiredOption("--repo <owner/name>", "GitHub repository (owner/name)")
  .option(
    "-e, --environment <name>",
    "Environment whose values to match (repeatable, default: RELIC_ENVIRONMENT or all)",
    collect,
  )
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--min-length <n>", "Skip secret values shorter than this (default: 8)")
  .option("--commits <n>", "Recent commits to scan (default: 30)")
  .option("--runs <n>", "Recent Actions workflow runs to scan (default: 10)")
  .option("--json", "Print results as JSON")
  .action((options: ScanGithubOptions) => scanGithub(options));

registerSecretsCommands(program);
registerExportCommand(program);

program
  .command("history")
  .description("List previous versions of a secret")
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--grant <id>", "Use a specific approved access grant for a protected environment")
  .option("--reveal", "Decrypt values locally and print them")
  .option("--audit", "With --reveal, record the read in the project's activity log")
  .option("--version <version>", "Reveal only this version (needs --reveal)")
  .option("--json", "Print machine-readable JSON")
  .option("-y, --yes", "Skip the --reveal confirmation")
  .argument("<key>", "Secret key")
  .action(
    (
      key: string,
      options: {
        environment: string;
        folder?: string;
        project?: string;
        grant?: string;
        reveal?: boolean;
        audit?: boolean;
        version?: string;
        json?: boolean;
        yes?: boolean;
      },
    ) => history(key, options),
  );

program
  .command("rollback")
  .description("Restore a previous version of a secret")
  .requiredOption("-e, --environment <name>", "Environment name (required)")
  .requiredOption("--to <version>", "Version to restore (see relic history)")
  .option("-f, --folder <name>", "Folder name (optional)")
  .option("-p, --project <id>", "Project ID (optional, defaults to relic.toml or RELIC_PROJECT_ID)")
  .option("--json", "Print machine-readable JSON (needs --yes)")
  .option("-y, --yes", "Skip the confirmation prompt")
  .argument("<key>", "Secret key")
  .action(
    (
      key: string,
      options: {
        environment: string;
        to: string;
        folder?: string;
        project?: string;
        json?: boolean;
        yes?: boolean;
      },
    ) => rollback(key, options),
  );

program
  .command("version")
  .description("Show current version")
  .action(() => {
    console.log(pkg.version);
  });

program.command("upgrade").description("Upgrade Relic to the latest version").action(upgrade);

registerPasswordPrompt(program);

try {
  await program.parseAsync();
} catch (err) {
  if (err instanceof ProfileError) {
    ui.err.fail(err.message);
    process.exit(1);
  }
  if (err instanceof CommanderError) {
    if (err.code === "commander.helpDisplayed" || err.code === "commander.version") {
      process.exit(0);
    }

    if (err.code === "commander.help") {
      process.exit(err.exitCode);
    }

    const message = parseErrorMessage(err, program, argv);
    ui.err.fail(message);
    if (wantsJson(program, argv)) printJsonError("invalid_option", message);
    process.exit(1);
  }

  throw err;
}
