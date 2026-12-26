import { exec, execFile, execSync } from "node:child_process";
import { dirname } from "node:path";
import { trackEvent } from "@repo/logger";
import ora from "../lib/spinner";
import { exitWithTelemetry } from "../lib/telemetry";
import * as ui from "../lib/ui";
import pkg from "../package.json";
import {
  canUpgradeInPlace,
  detectInstallMethodFromExecutablePath,
  getLocateCommand,
  getUpgradeCommand,
  type InstallMethod,
  POWERSHELL_INSTALL_COMMAND,
  parseLocateOutput,
  parseVersionOutput,
  resolveExecutablePath,
  resolveRealPath,
  SHELL_INSTALL_COMMAND,
  upgradedExecutablePath,
} from "./upgrade.install-method";

function tryExec(cmd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(cmd, { encoding: "utf-8", timeout: 10_000 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

/** `argv[0]` for script installs; `execPath` for standalone binaries (where `argv[0]` is "bun"). */
function executableCandidates(): string[] {
  const candidates = [resolveExecutablePath(), resolveRealPath(process.execPath)];
  return [...new Set(candidates.filter((path): path is string => !!path))];
}

async function detectInstallMethod(): Promise<{ method: InstallMethod; exePath: string | null }> {
  for (const exePath of executableCandidates()) {
    const fromExecutable = detectInstallMethodFromExecutablePath(exePath);
    if (fromExecutable) return { method: fromExecutable, exePath };
  }

  return { method: await probeInstallMethod(), exePath: null };
}

async function probeInstallMethod(): Promise<InstallMethod> {
  if (process.platform !== "win32") {
    try {
      await tryExec("brew list relic");
      return "homebrew";
    } catch {
      // not installed via homebrew
    }
  }

  try {
    const result = await tryExec("npm list -g relic");
    if (result.includes("relic@")) return "npm";
  } catch {
    // not installed via npm
  }

  try {
    const result = await tryExec("bun pm ls -g");
    if (result.includes("relic@")) return "bun";
  } catch {
    // not installed via bun
  }

  return "unknown";
}

export function renderDuplicateInstallations(
  upgraded: string,
  others: string[],
  to: ui.Printer = ui.out,
): void {
  to.warn("Multiple relic installs on PATH. You may still run an older copy in new shells.");
  to.detail(`Upgraded: ${upgraded}`);
  for (const other of others) to.detail(`Also on PATH: ${other}`);
  to.detail(
    "Remove the extra install, for example with `bun remove -g relic`, or reorder PATH. Then run `relic version`.",
  );
}

/** The ways to upgrade when nothing says how this copy was installed. */
export function renderUnknownMethod(
  update: string | null,
  platform: NodeJS.Platform = process.platform,
  to: ui.Printer = ui.out,
): void {
  to.warn("Could not detect how relic was installed");
  if (update) to.detail(`Update available: ${update}`);
  to.blank();
  to.hint("Upgrade with one of these:");
  const commands =
    platform === "win32"
      ? [POWERSHELL_INSTALL_COMMAND, "npm install -g relic@latest"]
      : ["brew upgrade relic", "npm install -g relic@latest", SHELL_INSTALL_COMMAND];
  for (const command of commands) to.line(ui.cmdLine(command));
  to.blank();
  to.hint("Or download it from https://github.com/heycupola/relic/releases");
}

/** Windows cannot replace a running binary, so the person runs the command. */
export function renderLockedUpgrade(
  update: string | null,
  command: string,
  to: ui.Printer = ui.out,
): void {
  const locked = `Windows locks relic.exe while it runs. Run \`${command}\` to upgrade.`;
  to.note(update ? `Update available: ${update}. ${locked}` : locked);
}

/** Says that the package manager finished without replacing the binary. */
export function renderUnchangedVersion(command: string, to: ui.Printer = ui.out): void {
  to.detail("A new version can take a few minutes to reach every download server.");
  to.detail(`Try again later, or run \`${command}\``);
}

/** Asks the binary on disk, because a package manager can succeed and leave the old one in place. */
export function readInstalledVersion(exePath: string | null): Promise<string | null> {
  const path = exePath && upgradedExecutablePath(exePath);
  if (!path) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(path, ["--version"], { encoding: "utf-8", timeout: 10_000 }, (err, stdout) => {
      resolve(err ? null : parseVersionOutput(stdout));
    });
  });
}

async function warnAboutDuplicateInstallations(currentExe: string | null): Promise<void> {
  if (!currentExe) return;

  try {
    const paths = parseLocateOutput(await tryExec(getLocateCommand()));
    if (paths.length <= 1) return;

    const currentResolved = resolveRealPath(currentExe);
    const others = paths
      .map((p) => resolveRealPath(p))
      .filter((resolved) => resolved !== currentResolved);

    if (others.length === 0) return;

    renderDuplicateInstallations(currentResolved, others);
  } catch {
    // ignore
  }
}

async function getLatestVersion(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    const response = await fetch("https://registry.npmjs.org/relic/latest", {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    const data = (await response.json()) as { version: string };
    return data.version;
  } catch {
    return null;
  }
}

/** The install script honours `RELIC_INSTALL_DIR`; reuse the directory of the running binary. */
function upgradeEnv(method: InstallMethod, exePath: string | null): NodeJS.ProcessEnv {
  if (method !== "script" || !exePath) return process.env;
  return { ...process.env, RELIC_INSTALL_DIR: dirname(dirname(exePath)) };
}

export default async function upgrade() {
  const spinner = ora("Checking for updates...").start();

  const [{ method, exePath }, latestVersion] = await Promise.all([
    detectInstallMethod(),
    getLatestVersion(),
  ]);
  const runningExe = exePath ?? executableCandidates()[0] ?? null;

  const currentVersion = pkg.version;

  if (latestVersion && latestVersion === currentVersion) {
    spinner.succeed(`Already on the latest version (v${currentVersion})`);
    trackEvent("cli_command_executed", { command: "upgrade", already_latest: true });
    return;
  }

  const update = latestVersion ? `v${currentVersion} → v${latestVersion}` : null;

  if (method === "unknown") {
    spinner.stop();
    renderUnknownMethod(update);
    trackEvent("cli_command_executed", { command: "upgrade", method: "unknown" });
    return;
  }

  const upgradeCmd = getUpgradeCommand(method);

  if (!canUpgradeInPlace(method)) {
    spinner.stop();
    renderLockedUpgrade(update, upgradeCmd);
    trackEvent("cli_command_executed", { command: "upgrade", method, in_place: false });
    return;
  }

  spinner.text = update ? `Upgrading ${update} via ${method}...` : `Upgrading via ${method}...`;

  try {
    execSync(upgradeCmd, { stdio: "inherit", env: upgradeEnv(method, exePath) });
    if (latestVersion && (await readInstalledVersion(exePath)) === currentVersion) {
      spinner.fail(`Still on v${currentVersion}. v${latestVersion} was not installed.`);
      renderUnchangedVersion(upgradeCmd);
      trackEvent("cli_command_executed", {
        command: "upgrade",
        method,
        success: false,
        unchanged: true,
      });
      return await exitWithTelemetry(1);
    }
    spinner.succeed(
      latestVersion ? `Upgraded to v${latestVersion} via ${method}` : `Upgraded via ${method}`,
    );
    trackEvent("cli_command_executed", {
      command: "upgrade",
      method,
      from: currentVersion,
      to: latestVersion,
    });
    await warnAboutDuplicateInstallations(runningExe);
  } catch {
    spinner.fail(`Failed to upgrade via ${method}`);
    ui.out.detail(`Try it by hand with \`${upgradeCmd}\``);
    trackEvent("cli_command_executed", {
      command: "upgrade",
      method,
      success: false,
    });
    await exitWithTelemetry(1);
  }
}
