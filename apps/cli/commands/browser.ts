import type { Command } from "commander";
import { installBrowserHosts, uninstallBrowserHosts } from "../lib/browser-host-install";
import { getErrorMessage } from "../lib/cli";
import * as ui from "../lib/ui";

export interface BrowserInstallOptions {
  extensionId?: string;
}

export function renderInstallResult(
  result: { extensionId: string; written: string[] },
  to: ui.Printer = ui.out,
): void {
  to.ok(`Installed the browser hosts for chrome-extension://${result.extensionId}/`);
  for (const path of result.written) to.detail(`Wrote ${path}`);
}

export function renderUninstallResult(
  result: { removed: string[] },
  to: ui.Printer = ui.out,
): void {
  if (result.removed.length === 0) {
    to.note("The browser hosts are not installed");
    return;
  }
  to.ok("Removed the browser hosts");
  for (const path of result.removed) to.detail(`Removed ${path}`);
}

export async function runBrowserInstall(options: BrowserInstallOptions): Promise<void> {
  try {
    renderInstallResult(await installBrowserHosts(options));
  } catch (err) {
    ui.err.fail(getErrorMessage(err));
    process.exitCode = 1;
  }
}

export async function runBrowserUninstall(): Promise<void> {
  try {
    renderUninstallResult(await uninstallBrowserHosts());
  } catch (err) {
    ui.err.fail(getErrorMessage(err));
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
