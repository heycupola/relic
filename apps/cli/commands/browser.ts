import type { Command } from "commander";
import pc from "picocolors";
import { installBrowserHosts, uninstallBrowserHosts } from "../lib/browser-host-install";
import { getErrorMessage } from "../lib/cli";

export interface BrowserInstallOptions {
  extensionId?: string;
}

export function formatInstallResult(result: { extensionId: string; written: string[] }): string {
  const lines = [
    `  ${pc.green("✓")} Installed Relic browser hosts for chrome-extension://${result.extensionId}/`,
    "",
  ];
  for (const path of result.written) {
    lines.push(`    ${pc.dim("wrote")} ${path}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function formatUninstallResult(result: { removed: string[] }): string {
  if (result.removed.length === 0) {
    return "\n  Relic browser hosts are not installed.\n";
  }
  const lines = [`  ${pc.green("✓")} Removed Relic browser hosts`, ""];
  for (const path of result.removed) {
    lines.push(`    ${pc.dim("removed")} ${path}`);
  }
  lines.push("");
  return lines.join("\n");
}

export async function runBrowserInstall(options: BrowserInstallOptions): Promise<void> {
  try {
    console.log(formatInstallResult(await installBrowserHosts(options)));
  } catch (err) {
    console.error(`\n  ${pc.red(pc.bold("relic browser:"))} ${getErrorMessage(err)}\n`);
    process.exitCode = 1;
  }
}

export async function runBrowserUninstall(): Promise<void> {
  try {
    console.log(formatUninstallResult(await uninstallBrowserHosts()));
  } catch (err) {
    console.error(`\n  ${pc.red(pc.bold("relic browser:"))} ${getErrorMessage(err)}\n`);
    process.exitCode = 1;
  }
}

export function registerBrowserCommands(program: Command): void {
  const browser = program
    .command("browser")
    .description("Install or remove the browser extension native hosts");

  browser
    .command("install")
    .description("Write both native host wrappers, browser manifests and Windows registry entries")
    .option(
      "--extension-id <id>",
      "32-letter Chrome extension ID (defaults to the Chrome Web Store ID; pass it for an unpacked build)",
    )
    .action((options: BrowserInstallOptions) => runBrowserInstall(options));

  browser
    .command("uninstall")
    .description("Remove both native host wrappers, browser manifests and Windows registry entries")
    .action(() => runBrowserUninstall());
}
