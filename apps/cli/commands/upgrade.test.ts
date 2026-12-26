import { describe, expect, test } from "bun:test";
import { join } from "node:path";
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

test("renderUnknownMethod prints commands that can be copied as whole lines", () => {
  const script = `
    const { renderUnknownMethod } = await import(${JSON.stringify(join(import.meta.dir, "upgrade.ts"))});
    renderUnknownMethod(null, "linux");
  `;
  const run = (color: Record<string, string>) => {
    const env: Record<string, string | undefined> = { ...process.env };
    for (const name of ["NO_COLOR", "FORCE_COLOR"]) delete env[name];
    const result = Bun.spawnSync([process.execPath, "-e", script], { env: { ...env, ...color } });
    return result.stdout.toString().split("\n");
  };

  expect(run({ NO_COLOR: "1" })).toContain("brew upgrade relic");
  expect(run({ FORCE_COLOR: "1" })).toContain("\u001B[1mbrew upgrade relic\u001B[22m");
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
