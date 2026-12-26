import { describe, expect, test } from "bun:test";
import { capturePrinter } from "../lib/ui.capture";
import { renderDuplicateInstallations, renderLockedUpgrade, renderUnknownMethod } from "./upgrade";
import { POWERSHELL_INSTALL_COMMAND, SHELL_INSTALL_COMMAND } from "./upgrade.install-method";

const UPDATE = "v1.2.3 → v1.3.0";

describe("renderUnknownMethod", () => {
  test("lists a command for each way to install", () => {
    const { lines, to } = capturePrinter();
    renderUnknownMethod(UPDATE, "linux", to);
    expect(lines).toEqual([
      expect.stringMatching(/^\S Could not detect how relic was installed$/),
      `  Update available: ${UPDATE}`,
      "",
      "Upgrade with one of these:",
      "brew upgrade relic",
      "npm install -g relic@latest",
      SHELL_INSTALL_COMMAND,
      "",
      "Or download it from https://github.com/heycupola/relic/releases",
    ]);
  });

  test("offers PowerShell on Windows, and no version when it is not known", () => {
    const { lines, to } = capturePrinter();
    renderUnknownMethod(null, "win32", to);
    expect(lines).toContain(POWERSHELL_INSTALL_COMMAND);
    expect(lines).not.toContain("brew upgrade relic");
    expect(lines.join("\n")).not.toContain("Update available");
  });
});

test("renderLockedUpgrade gives the command to run on Windows", () => {
  const { lines, to } = capturePrinter();
  renderLockedUpgrade(UPDATE, "scoop update relic", to);
  renderLockedUpgrade(null, "scoop update relic", to);
  const locked = "Windows locks relic.exe while it runs. Run scoop update relic to upgrade.";
  expect(lines[0]).toEndWith(` Update available: ${UPDATE}. ${locked}`);
  expect(lines[1]).toEndWith(` ${locked}`);
});

test("renderDuplicateInstallations names every other copy", () => {
  const { lines, to } = capturePrinter();
  renderDuplicateInstallations("/a/relic", ["/b/relic", "/c/relic"], to);
  expect(lines[0]).toContain("Multiple relic installs on PATH");
  expect(lines.slice(1, 4)).toEqual([
    "  Upgraded: /a/relic",
    "  Also on PATH: /b/relic",
    "  Also on PATH: /c/relic",
  ]);
  expect(lines[4]).toContain("bun remove -g relic");
});
