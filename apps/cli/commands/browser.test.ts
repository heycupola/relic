import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BrowserHostKind,
  type BrowserInstallIO,
  buildInstallPlan,
  buildUninstallPlan,
  type HostInstallPlan,
  installBrowserHosts,
  loadHostTemplates,
  uninstallBrowserHosts,
} from "../lib/browser-host-install";
import { capturePrinter } from "../lib/ui.capture";
import { renderInstallResult, renderUninstallResult } from "./browser";

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const OTHER_EXTENSION_ID = "bbcdefghijklmnopabcdefghijklmnop";
const SAVE_MANIFEST = "com.withrelic.browser_host.json";
const FILL_MANIFEST = "com.withrelic.browser_fill.json";
const LINUX_DIRS = [
  ".config/google-chrome/NativeMessagingHosts",
  ".config/chromium/NativeMessagingHosts",
  ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts",
  ".config/microsoft-edge/NativeMessagingHosts",
];
const DARWIN_DIRS = [
  "Library/Application Support/Google/Chrome/NativeMessagingHosts",
  "Library/Application Support/Chromium/NativeMessagingHosts",
  "Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts",
  "Library/Application Support/Microsoft Edge/NativeMessagingHosts",
];
const WINDOWS_SAVE_KEYS = [
  "HKEY_CURRENT_USER\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.withrelic.browser_host",
  "HKEY_CURRENT_USER\\Software\\Chromium\\NativeMessagingHosts\\com.withrelic.browser_host",
  "HKEY_CURRENT_USER\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\com.withrelic.browser_host",
  "HKEY_CURRENT_USER\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.withrelic.browser_host",
];
const WINDOWS_FILL_KEYS = WINDOWS_SAVE_KEYS.map((key) =>
  key.replace("com.withrelic.browser_host", "com.withrelic.browser_fill"),
);

type IOCall = {
  op: string;
  path?: string;
  mode?: number;
  content?: string;
  file?: string;
  args?: string[];
};

function fakeIO(options: { existing?: string[]; execExitCodes?: number[] } = {}) {
  const calls: IOCall[] = [];
  const files = new Set(options.existing ?? []);
  const exitCodes = [...(options.execExitCodes ?? [])];
  const io: BrowserInstallIO = {
    async mkdir(path, mkdirOptions) {
      calls.push({
        op: "mkdir",
        path,
        ...(mkdirOptions?.mode !== undefined ? { mode: mkdirOptions.mode } : {}),
      });
    },
    async writeFile(path, content, writeOptions) {
      files.add(path);
      calls.push({
        op: "writeFile",
        path,
        content,
        ...(writeOptions?.mode !== undefined ? { mode: writeOptions.mode } : {}),
      });
    },
    async chmod(path, mode) {
      calls.push({ op: "chmod", path, mode });
    },
    async exists(path) {
      return files.has(path);
    },
    async rm(path) {
      files.delete(path);
      calls.push({ op: "rm", path });
    },
    async rmdir(path) {
      calls.push({ op: "rmdir", path });
      return true;
    },
    async exec(file, args) {
      calls.push({ op: "exec", file, args });
      return { exitCode: exitCodes.shift() ?? 0 };
    },
  };
  return { io, calls, files };
}

function planFor(plans: HostInstallPlan[], kind: BrowserHostKind): HostInstallPlan {
  const plan = plans.find((candidate) => candidate.kind === kind);
  if (!plan) throw new Error(`missing ${kind} plan`);
  return plan;
}

const tempDirs: string[] = [];
async function tempHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "relic-browser-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("browser install plans", () => {
  test("macOS and Linux write both hosts and a manifest for each browser", () => {
    for (const [platform, home, dirs] of [
      ["linux", "/home/dev", LINUX_DIRS],
      ["darwin", "/Users/dev", DARWIN_DIRS],
    ] as const) {
      const plans = buildInstallPlan({
        platform,
        home,
        extensionId: EXTENSION_ID,
        relicPath: "/usr/local/bin/relic",
        bunBinDir: "/usr/local/bin/bun",
      });
      expect(plans.map((plan) => plan.kind)).toEqual(["save", "fill"]);

      const save = planFor(plans, "save");
      const saveWrapper = `${home}/.relic/browser-host/relic-browser-host`;
      expect(save.wrapper.path).toBe(saveWrapper);
      expect(save.wrapper.mode).toBe(0o700);
      expect(save.wrapper.content).toContain(`RELIC_BROWSER_EXTENSION_ID="${EXTENSION_ID}"`);
      expect(save.wrapper.content).toContain(`PATH="/usr/local/bin/bun:/usr/bin:/bin"`);
      expect(save.wrapper.content).toContain(
        `exec "/usr/local/bin/relic" browser-host "$@" 2>/dev/null`,
      );
      expect(save.manifests.map((manifest) => manifest.path)).toEqual(
        dirs.map((dir) => `${home}/${dir}/${SAVE_MANIFEST}`),
      );
      expect(save.registry).toEqual([]);
      for (const manifest of save.manifests) {
        expect(JSON.parse(manifest.content)).toMatchObject({
          name: "com.withrelic.browser_host",
          path: saveWrapper,
          type: "stdio",
          allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
        });
      }

      const fill = planFor(plans, "fill");
      const fillWrapper = `${home}/.relic/browser-fill/relic-browser-fill`;
      expect(fill.wrapper.path).toBe(fillWrapper);
      expect(fill.wrapper.mode).toBe(0o700);
      expect(fill.wrapper.content).toContain(`RELIC_BROWSER_FILL_EXTENSION_ID="${EXTENSION_ID}"`);
      expect(fill.wrapper.content).toContain("RELIC_TELEMETRY=false");
      expect(fill.wrapper.content).toContain(
        `exec "/usr/local/bin/relic" browser-fill "$@" 2>/dev/null`,
      );
      expect(fill.manifests.map((manifest) => manifest.path)).toEqual(
        dirs.map((dir) => `${home}/${dir}/${FILL_MANIFEST}`),
      );
      expect(fill.registry).toEqual([]);
      for (const manifest of fill.manifests) {
        expect(JSON.parse(manifest.content)).toMatchObject({
          name: "com.withrelic.browser_fill",
          path: fillWrapper,
          type: "stdio",
          allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
        });
      }
    }
  });

  test("renders the templates from apps/browser-extension/native-host", async () => {
    const templates = await loadHostTemplates();
    const newDir = join(import.meta.dir, "..", "..", "browser-extension", "native-host");
    expect(templates.save.wrapper).toBe(
      await readFile(join(newDir, "relic-browser-host.sh.template"), "utf8"),
    );
    expect(templates.save.manifest).toBe(
      await readFile(join(newDir, "com.withrelic.browser_host.json.template"), "utf8"),
    );
    const fillTemplate = join(newDir, "relic-browser-fill.sh.template");
    if (await Bun.file(fillTemplate).exists()) {
      expect(templates.fill.wrapper).toBe(await readFile(fillTemplate, "utf8"));
    } else {
      expect(templates.fill.wrapper).toContain("browser-fill");
    }
  });

  test("uses manifest fields from a template and overrides path and origin", () => {
    const plans = buildInstallPlan({
      platform: "linux",
      home: "/home/dev",
      extensionId: EXTENSION_ID,
      relicPath: "/usr/bin/relic",
      bunBinDir: "/usr/bin",
      templates: {
        save: {
          manifest: JSON.stringify({
            name: "com.withrelic.browser_host",
            description: "Custom save host",
            path: "__ABSOLUTE_WRAPPER_PATH__",
            type: "stdio",
            allowed_origins: ["chrome-extension://__EXTENSION_ID__/"],
          }),
          wrapper: `#!/bin/sh
export RELIC_BROWSER_EXTENSION_ID="__EXTENSION_ID__"
export PATH="__BUN_BIN_DIR__:/usr/bin:/bin"
exec "__ABSOLUTE_RELIC_PATH__" browser-host "$@" 2>/dev/null
`,
        },
      },
    });
    const save = planFor(plans, "save");
    expect(JSON.parse(save.manifests[0]!.content)).toMatchObject({
      name: "com.withrelic.browser_host",
      description: "Custom save host",
      path: save.wrapper.path,
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
    expect(save.wrapper.content).toContain(`RELIC_BROWSER_EXTENSION_ID="${EXTENSION_ID}"`);
    expect(save.wrapper.content).toContain(`exec "/usr/bin/relic" browser-host "$@"`);
  });

  test("supports merged templates that share one extension ID placeholder", () => {
    const plans = buildInstallPlan({
      platform: "darwin",
      home: "/Users/dev",
      extensionId: EXTENSION_ID,
      relicPath: "/usr/bin/relic",
      bunBinDir: "/usr/bin",
      templates: {
        fill: {
          manifest: `{
  "name": "com.withrelic.browser_fill",
  "description": "Relic Fill",
  "path": "__ABSOLUTE_WRAPPER_PATH__",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://__EXTENSION_ID__/"]
}
`,
          wrapper: `#!/bin/sh
export RELIC_BROWSER_FILL_EXTENSION_ID="__EXTENSION_ID__"
export PATH="__BUN_BIN_DIR__:/usr/bin:/bin"
exec "__ABSOLUTE_RELIC_PATH__" browser-fill "$@" 2>/dev/null
`,
        },
      },
    });
    const fill = planFor(plans, "fill");
    expect(fill.wrapper.content).toContain(`RELIC_BROWSER_FILL_EXTENSION_ID="${EXTENSION_ID}"`);
    expect(JSON.parse(fill.manifests[0]!.content)).toMatchObject({
      name: "com.withrelic.browser_fill",
      path: fill.wrapper.path,
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
  });

  test("escapes shell values inside double-quoted wrapper lines", () => {
    const plans = buildInstallPlan({
      platform: "darwin",
      home: "/Users/dev",
      extensionId: EXTENSION_ID,
      relicPath: "/Users/dev/My Tools/$relic",
      bunBinDir: "/Users/dev/bun bin",
    });
    const save = planFor(plans, "save");
    expect(save.wrapper.content).toContain(`PATH="/Users/dev/bun bin:/usr/bin:/bin"`);
    expect(save.wrapper.content).toContain(
      `exec "/Users/dev/My Tools/\\$relic" browser-host "$@" 2>/dev/null`,
    );
  });

  test("Windows writes .bat wrappers, one manifest per host and eight registry entries", () => {
    const plans = buildInstallPlan({
      platform: "win32",
      home: "C:\\Users\\dev",
      extensionId: EXTENSION_ID,
      relicPath: "C:\\Users\\dev\\AppData\\Local\\Programs\\relic\\relic.exe",
      bunBinDir: "C:\\Users\\dev\\.bun\\bin",
    });

    const save = planFor(plans, "save");
    const fill = planFor(plans, "fill");
    const saveWrapper = "C:\\Users\\dev\\.relic\\browser-host\\relic-browser-host.bat";
    const fillWrapper = "C:\\Users\\dev\\.relic\\browser-fill\\relic-browser-fill.bat";
    const saveManifest = "C:\\Users\\dev\\.relic\\browser-host\\com.withrelic.browser_host.json";
    const fillManifest = "C:\\Users\\dev\\.relic\\browser-fill\\com.withrelic.browser_fill.json";

    expect(save.wrapper.path).toBe(saveWrapper);
    expect(save.wrapper.mode).toBeNull();
    expect(save.wrapper.content).toContain("@echo off\r\n");
    expect(save.wrapper.content).toContain(`set "RELIC_BROWSER_EXTENSION_ID=${EXTENSION_ID}"`);
    expect(save.wrapper.content).toContain(`set "PATH=C:\\Users\\dev\\.bun\\bin;%PATH%"`);
    expect(save.wrapper.content).toContain(
      `"C:\\Users\\dev\\AppData\\Local\\Programs\\relic\\relic.exe" browser-host %* 2>NUL`,
    );
    expect(save.manifests).toHaveLength(1);
    expect(save.manifests[0]?.path).toBe(saveManifest);
    expect(JSON.parse(save.manifests[0]!.content)).toMatchObject({
      path: saveWrapper,
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
    expect(save.registry).toEqual(WINDOWS_SAVE_KEYS.map((key) => ({ key, value: saveManifest })));
    expect(save.directories).toEqual([]);

    expect(fill.wrapper.path).toBe(fillWrapper);
    expect(fill.wrapper.mode).toBeNull();
    expect(fill.wrapper.content).toContain(`set "RELIC_BROWSER_FILL_EXTENSION_ID=${EXTENSION_ID}"`);
    expect(fill.wrapper.content).toContain(`set "RELIC_TELEMETRY=false"`);
    expect(fill.wrapper.content).toContain(`browser-fill %* 2>NUL`);
    expect(fill.manifests).toHaveLength(1);
    expect(fill.manifests[0]?.path).toBe(fillManifest);
    expect(JSON.parse(fill.manifests[0]!.content)).toMatchObject({
      path: fillWrapper,
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
    expect(fill.registry).toEqual(WINDOWS_FILL_KEYS.map((key) => ({ key, value: fillManifest })));
  });

  test("rejects extension IDs that the host would not accept", () => {
    for (const extensionId of [
      "",
      EXTENSION_ID.toUpperCase(),
      `${EXTENSION_ID}a`,
      EXTENSION_ID.slice(1),
      "q".repeat(32),
      "abcdefghijklmnopabcdefghijklmno/",
    ]) {
      expect(() =>
        buildInstallPlan({
          platform: "linux",
          home: "/home/dev",
          extensionId,
          relicPath: "/usr/bin/relic",
          bunBinDir: "/usr/bin",
        }),
      ).toThrow("32 letters");
    }
  });
});

describe("browser install and uninstall", () => {
  test("uses the published default unless --extension-id is provided", async () => {
    const { io, calls } = fakeIO();
    const result = await installBrowserHosts(
      {},
      {
        platform: "linux",
        home: "/home/dev",
        relicPath: "/usr/bin/relic",
        bunBinDir: "/usr/bin",
        defaultExtensionId: EXTENSION_ID,
        io,
      },
    );

    expect(result.extensionId).toBe(EXTENSION_ID);
    expect(result.written).toContain("/home/dev/.relic/browser-host/relic-browser-host");
    expect(result.written).toContain("/home/dev/.relic/browser-fill/relic-browser-fill");
    const contents = calls
      .filter((call) => call.op === "writeFile")
      .map((call) => call.content ?? "")
      .join("\n");
    expect(contents).toContain(`chrome-extension://${EXTENSION_ID}/`);
    expect(contents).toContain(`RELIC_BROWSER_EXTENSION_ID="${EXTENSION_ID}"`);
    expect(contents).toContain(`RELIC_BROWSER_FILL_EXTENSION_ID="${EXTENSION_ID}"`);

    const override = await installBrowserHosts(
      { extensionId: OTHER_EXTENSION_ID },
      {
        platform: "linux",
        home: "/home/dev",
        relicPath: "/usr/bin/relic",
        bunBinDir: "/usr/bin",
        defaultExtensionId: EXTENSION_ID,
        io: fakeIO().io,
      },
    );
    expect(override.extensionId).toBe(OTHER_EXTENSION_ID);
  });

  test("requires an extension ID when no published ID is configured", async () => {
    const { io } = fakeIO();
    const deps = {
      platform: "linux" as const,
      home: "/home/dev",
      relicPath: "/usr/bin/relic",
      bunBinDir: "/usr/bin",
      io,
    };
    await expect(installBrowserHosts({}, { ...deps, defaultExtensionId: "" })).rejects.toThrow(
      "No published extension ID",
    );
    await expect(installBrowserHosts({ extensionId: "not-an-id" }, deps)).rejects.toThrow(
      "32 letters",
    );
  });

  test("Windows writes the .bat wrappers and registry entries, then removes both hosts", async () => {
    const installIO = fakeIO();
    const installed = await installBrowserHosts(
      { extensionId: EXTENSION_ID },
      {
        platform: "win32",
        home: "C:\\Users\\dev",
        relicPath: "C:\\relic\\relic.exe",
        bunBinDir: "C:\\bun",
        io: installIO.io,
      },
    );

    const saveWrapper = "C:\\Users\\dev\\.relic\\browser-host\\relic-browser-host.bat";
    const fillWrapper = "C:\\Users\\dev\\.relic\\browser-fill\\relic-browser-fill.bat";
    const saveManifest = "C:\\Users\\dev\\.relic\\browser-host\\com.withrelic.browser_host.json";
    const fillManifest = "C:\\Users\\dev\\.relic\\browser-fill\\com.withrelic.browser_fill.json";
    expect(installed.written).toEqual([
      saveWrapper,
      saveManifest,
      ...WINDOWS_SAVE_KEYS,
      fillWrapper,
      fillManifest,
      ...WINDOWS_FILL_KEYS,
    ]);
    expect(installIO.calls.some((call) => call.op === "chmod")).toBe(false);
    expect(installIO.calls.filter((call) => call.op === "exec").map((call) => call.args)).toEqual([
      ...WINDOWS_SAVE_KEYS.map((key) => [
        "add",
        key,
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        saveManifest,
        "/f",
      ]),
      ...WINDOWS_FILL_KEYS.map((key) => [
        "add",
        key,
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        fillManifest,
        "/f",
      ]),
    ]);

    const uninstallIO = fakeIO({
      existing: [
        saveWrapper,
        saveManifest,
        "C:\\Users\\dev\\.relic\\browser-host",
        fillWrapper,
        fillManifest,
        "C:\\Users\\dev\\.relic\\browser-fill",
      ],
      execExitCodes: [0, 0, 0, 0, 0, 0, 0, 0],
    });
    const removed = await uninstallBrowserHosts({
      platform: "win32",
      home: "C:\\Users\\dev",
      io: uninstallIO.io,
    });

    expect(removed.removed).toEqual([
      saveWrapper,
      saveManifest,
      ...WINDOWS_SAVE_KEYS,
      "C:\\Users\\dev\\.relic\\browser-host",
      fillWrapper,
      fillManifest,
      ...WINDOWS_FILL_KEYS,
      "C:\\Users\\dev\\.relic\\browser-fill",
    ]);
    expect(uninstallIO.calls.filter((call) => call.op === "exec").map((call) => call.args)).toEqual(
      [
        ...WINDOWS_SAVE_KEYS.map((key) => ["delete", key, "/f"]),
        ...WINDOWS_FILL_KEYS.map((key) => ["delete", key, "/f"]),
      ],
    );
  });

  test("registry failures stop installation with a clear error", async () => {
    const { io } = fakeIO({ execExitCodes: [1] });
    await expect(
      installBrowserHosts(
        { extensionId: EXTENSION_ID },
        {
          platform: "win32",
          home: "C:\\Users\\dev",
          relicPath: "C:\\relic\\relic.exe",
          bunBinDir: "C:\\bun",
          io,
        },
      ),
    ).rejects.toThrow("Could not write registry key");
  });

  test("uninstall leaves missing entries alone and reports nothing removed", async () => {
    const { io, calls } = fakeIO();
    const result = await uninstallBrowserHosts({ platform: "linux", home: "/home/dev", io });
    expect(result.removed).toEqual([]);
    expect(calls.some((call) => call.op === "rm")).toBe(false);
    const { lines, to } = capturePrinter();
    renderUninstallResult(result, to);
    expect(lines).toEqual([expect.stringMatching(/^\S The browser hosts are not installed$/)]);
  });

  test("installs and removes real Linux files for both hosts with mode 700", async () => {
    const home = await tempHome();
    const installed = await installBrowserHosts(
      { extensionId: EXTENSION_ID },
      {
        platform: "linux",
        home,
        relicPath: "/usr/local/bin/relic",
        bunBinDir: "/usr/local/bin",
      },
    );

    const saveDir = join(home, ".relic", "browser-host");
    const saveWrapper = join(saveDir, "relic-browser-host");
    const fillDir = join(home, ".relic", "browser-fill");
    const fillWrapper = join(fillDir, "relic-browser-fill");
    expect(installed.written).toContain(saveWrapper);
    expect(installed.written).toContain(fillWrapper);
    expect((await stat(saveDir)).mode & 0o777).toBe(0o700);
    expect((await stat(saveWrapper)).mode & 0o777).toBe(0o700);
    expect((await stat(fillDir)).mode & 0o777).toBe(0o700);
    expect((await stat(fillWrapper)).mode & 0o777).toBe(0o700);
    expect(await readFile(saveWrapper, "utf8")).toContain(
      `RELIC_BROWSER_EXTENSION_ID="${EXTENSION_ID}"`,
    );
    expect(await readFile(fillWrapper, "utf8")).toContain(
      `RELIC_BROWSER_FILL_EXTENSION_ID="${EXTENSION_ID}"`,
    );

    for (const dir of LINUX_DIRS) {
      for (const [name, wrapper, description] of [
        [SAVE_MANIFEST, saveWrapper, "com.withrelic.browser_host"],
        [FILL_MANIFEST, fillWrapper, "com.withrelic.browser_fill"],
      ] as const) {
        const path = join(home, dir, name);
        expect(installed.written).toContain(path);
        expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
          name: description,
          path: wrapper,
          allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
        });
      }
    }
    const printed = capturePrinter();
    renderInstallResult(installed, printed.to);
    expect(printed.lines[0]).toMatch(/^\S Installed the browser hosts for chrome-extension:/);
    expect(printed.lines[0]).toContain(EXTENSION_ID);
    expect(printed.lines.slice(1)).toEqual(installed.written.map((path) => `  Wrote ${path}`));

    const removed = await uninstallBrowserHosts({ platform: "linux", home });
    const uninstalled = capturePrinter();
    renderUninstallResult(removed, uninstalled.to);
    expect(uninstalled.lines).toEqual([
      expect.stringMatching(/^\S Removed the browser hosts$/),
      ...removed.removed.map((path) => `  Removed ${path}`),
    ]);
    expect(removed.removed).toContain(saveWrapper);
    expect(removed.removed).toContain(fillWrapper);
    expect(removed.removed).toContain(saveDir);
    expect(removed.removed).toContain(fillDir);
    await expect(stat(saveWrapper)).rejects.toThrow();
    await expect(stat(fillWrapper)).rejects.toThrow();
    await expect(stat(saveDir)).rejects.toThrow();
    await expect(stat(fillDir)).rejects.toThrow();
    for (const dir of LINUX_DIRS) {
      await expect(stat(join(home, dir, SAVE_MANIFEST))).rejects.toThrow();
      await expect(stat(join(home, dir, FILL_MANIFEST))).rejects.toThrow();
    }
    expect((await uninstallBrowserHosts({ platform: "linux", home })).removed).toEqual([]);
  });

  test("installs real macOS files in each browser's Application Support folder", async () => {
    const home = await tempHome();
    const installed = await installBrowserHosts(
      { extensionId: EXTENSION_ID },
      {
        platform: "darwin",
        home,
        relicPath: "/Applications/relic",
        bunBinDir: "/opt/homebrew/bin",
      },
    );

    const chromeManifest = join(
      home,
      "Library",
      "Application Support",
      "Google",
      "Chrome",
      "NativeMessagingHosts",
      SAVE_MANIFEST,
    );
    const fillManifest = join(
      home,
      "Library",
      "Application Support",
      "Google",
      "Chrome",
      "NativeMessagingHosts",
      FILL_MANIFEST,
    );
    expect(installed.written).toContain(chromeManifest);
    expect(installed.written).toContain(fillManifest);
    expect(JSON.parse(await readFile(chromeManifest, "utf8"))).toMatchObject({
      name: "com.withrelic.browser_host",
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
    expect(JSON.parse(await readFile(fillManifest, "utf8"))).toMatchObject({
      name: "com.withrelic.browser_fill",
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
    const removed = await uninstallBrowserHosts({ platform: "darwin", home });
    expect(removed.removed).toContain(chromeManifest);
    expect(removed.removed).toContain(fillManifest);
  });

  test("uninstall removes files and registry entries from both host plans", async () => {
    const plans = buildUninstallPlan("linux", "/home/dev");
    expect(plans.map((plan) => plan.kind)).toEqual(["save", "fill"]);
    const existing = plans.flatMap((plan) => [...plan.files, plan.wrapperDir]);
    const { io } = fakeIO({ existing });
    expect(await uninstallBrowserHosts({ platform: "linux", home: "/home/dev", io })).toEqual({
      removed: existing,
    });
  });
});

describe("relic browser CLI", () => {
  test("install and uninstall are wired through index.ts for both hosts", async () => {
    const home = await tempHome();
    const binDir = join(home, "bin");
    const fakeRelic = join(binDir, "relic");
    await Bun.write(fakeRelic, "#!/bin/sh\nexit 0\n");
    await chmod(fakeRelic, 0o755);

    const env = {
      ...process.env,
      HOME: home,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      RELIC_TELEMETRY: "false",
    };
    const cli = join(import.meta.dir, "..", "index.ts");
    const install = Bun.spawnSync(
      [
        process.execPath,
        "--no-env-file",
        cli,
        "browser",
        "install",
        "--extension-id",
        EXTENSION_ID,
      ],
      { cwd: home, env, stdout: "pipe", stderr: "pipe" },
    );
    expect(install.exitCode).toBe(0);
    expect(install.stderr.toString()).not.toContain("Error");
    const saveWrapper = join(home, ".relic", "browser-host", "relic-browser-host");
    const fillWrapper = join(home, ".relic", "browser-fill", "relic-browser-fill");
    expect(install.stdout.toString()).toContain(saveWrapper);
    expect(install.stdout.toString()).toContain(fillWrapper);
    expect((await stat(saveWrapper)).mode & 0o777).toBe(0o700);
    expect((await stat(fillWrapper)).mode & 0o777).toBe(0o700);

    const uninstall = Bun.spawnSync(
      [process.execPath, "--no-env-file", cli, "browser", "uninstall"],
      { cwd: home, env, stdout: "pipe", stderr: "pipe" },
    );
    expect(uninstall.exitCode).toBe(0);
    expect(uninstall.stdout.toString()).toContain(saveWrapper);
    expect(uninstall.stdout.toString()).toContain(fillWrapper);
    await expect(stat(saveWrapper)).rejects.toThrow();
    await expect(stat(fillWrapper)).rejects.toThrow();
  });

  test("invalid extension IDs exit with a clear message", async () => {
    const home = await tempHome();
    const cli = join(import.meta.dir, "..", "index.ts");
    const result = Bun.spawnSync(
      [process.execPath, "--no-env-file", cli, "browser", "install", "--extension-id", "nope"],
      {
        cwd: home,
        env: { ...process.env, HOME: home, RELIC_TELEMETRY: "false" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("32 letters");
    expect(result.stdout.toString()).not.toContain("Installed");
  });
});
