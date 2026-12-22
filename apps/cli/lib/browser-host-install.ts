import { access, chmod, mkdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { NATIVE_HOST_NAME, resolveAllowedOrigin } from "../commands/browser-host";
import { isCompiledBinaryPath } from "../ffi/helper";

export type BrowserHostKind = "save" | "fill";

export class BrowserInstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserInstallError";
  }
}

// Chrome Web Store ID used when --extension-id is omitted. Unpacked builds get
// a different ID and must pass --extension-id.
export const PUBLISHED_EXTENSION_ID = "mbofjldndffjneofkdkelbgbcneijleb";

interface HostSpec {
  hostName: string;
  command: "browser-host" | "browser-fill";
  envVar: string;
  extraEnv: Readonly<Record<string, string>>;
  wrapperDir: string;
  wrapperBase: string;
  manifestName: string;
  manifestTemplate: string;
  wrapperTemplate: string;
}

const HOSTS: Record<BrowserHostKind, HostSpec> = {
  save: {
    hostName: NATIVE_HOST_NAME,
    command: "browser-host",
    envVar: "RELIC_BROWSER_EXTENSION_ID",
    extraEnv: {},
    wrapperDir: "browser-host",
    wrapperBase: "relic-browser-host",
    manifestName: `${NATIVE_HOST_NAME}.json`,
    manifestTemplate: `${NATIVE_HOST_NAME}.json.template`,
    wrapperTemplate: "relic-browser-host.sh.template",
  },
  fill: {
    hostName: "com.withrelic.browser_fill",
    command: "browser-fill",
    envVar: "RELIC_BROWSER_FILL_EXTENSION_ID",
    extraEnv: { RELIC_TELEMETRY: "false" },
    wrapperDir: "browser-fill",
    wrapperBase: "relic-browser-fill",
    manifestName: "com.withrelic.browser_fill.json",
    manifestTemplate: "com.withrelic.browser_fill.json.template",
    wrapperTemplate: "relic-browser-fill.sh.template",
  },
};

const HOST_KINDS: readonly BrowserHostKind[] = ["save", "fill"];

export interface HostTemplates {
  manifest: string;
  wrapper: string;
}

const FALLBACK_TEMPLATES: Record<BrowserHostKind, HostTemplates> = {
  save: {
    manifest: `{
  "name": "com.withrelic.browser_host",
  "description": "Relic save-only browser host",
  "path": "__ABSOLUTE_WRAPPER_PATH__",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://__EXTENSION_ID__/"]
}
`,
    wrapper: `#!/bin/sh
# Relic browser host wrapper. Install by hand; see apps/browser-extension/README.md.
# Chrome passes the calling extension origin as $1. The host rejects any origin
# other than chrome-extension://$RELIC_BROWSER_EXTENSION_ID/.
# stderr is discarded so nothing reaches Chrome's logs.

RELIC_BROWSER_EXTENSION_ID="__EXTENSION_ID__"
export RELIC_BROWSER_EXTENSION_ID

# Chrome starts hosts with a minimal PATH; the relic CLI runs on bun.
PATH="__BUN_BIN_DIR__:/usr/bin:/bin"
export PATH

exec "__ABSOLUTE_RELIC_PATH__" browser-host "$@" 2>/dev/null
`,
  },
  fill: {
    manifest: `{
  "name": "com.withrelic.browser_fill",
  "description": "Relic Fill for macOS",
  "path": "__ABSOLUTE_FILL_WRAPPER_PATH__",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://__EXTENSION_ID__/"]
}
`,
    wrapper: `#!/bin/sh
# Relic Fill native host wrapper. Installed by relic browser install.
export RELIC_BROWSER_FILL_EXTENSION_ID="__EXTENSION_ID__"
export RELIC_TELEMETRY=false
export PATH="__BUN_BIN_DIR__:/usr/bin:/bin"
exec "__ABSOLUTE_RELIC_PATH__" browser-fill "$@" 2>/dev/null
`,
  },
};

interface BrowserTarget {
  darwin: readonly string[];
  linux: readonly string[];
  windowsKey: readonly string[];
}

const BROWSERS: readonly BrowserTarget[] = [
  {
    darwin: ["Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts"],
    linux: [".config", "google-chrome", "NativeMessagingHosts"],
    windowsKey: ["Software", "Google", "Chrome", "NativeMessagingHosts"],
  },
  {
    darwin: ["Library", "Application Support", "Chromium", "NativeMessagingHosts"],
    linux: [".config", "chromium", "NativeMessagingHosts"],
    windowsKey: ["Software", "Chromium", "NativeMessagingHosts"],
  },
  {
    darwin: [
      "Library",
      "Application Support",
      "BraveSoftware",
      "Brave-Browser",
      "NativeMessagingHosts",
    ],
    linux: [".config", "BraveSoftware", "Brave-Browser", "NativeMessagingHosts"],
    windowsKey: ["Software", "BraveSoftware", "Brave-Browser", "NativeMessagingHosts"],
  },
  {
    darwin: ["Library", "Application Support", "Microsoft Edge", "NativeMessagingHosts"],
    linux: [".config", "microsoft-edge", "NativeMessagingHosts"],
    windowsKey: ["Software", "Microsoft", "Edge", "NativeMessagingHosts"],
  },
];

function assertSupportedPlatform(
  platform: NodeJS.Platform,
): asserts platform is "darwin" | "linux" | "win32" {
  if (platform !== "darwin" && platform !== "linux" && platform !== "win32") {
    throw new BrowserInstallError(`Unsupported platform: ${platform}.`);
  }
}

function joinPath(platform: NodeJS.Platform, ...parts: string[]): string {
  return platform === "win32" ? win32.join(...parts) : posix.join(...parts);
}

function dirOf(platform: NodeJS.Platform, path: string): string {
  return platform === "win32" ? win32.dirname(path) : posix.dirname(path);
}

function windowsRegistryKey(target: BrowserTarget, hostName: string): string {
  return `HKEY_CURRENT_USER\\${[...target.windowsKey, hostName].join("\\")}`;
}

function batchValue(value: string): string {
  return value.replaceAll("%", "%%");
}

function escapeShellDoubleQuoted(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("$", "\\$")
    .replaceAll("`", "\\`");
}

export function renderWrapperTemplate(
  template: string,
  extensionId: string,
  relicPath: string,
  bunBinDir: string,
): string {
  return template
    .replaceAll("__EXTENSION_ID__", escapeShellDoubleQuoted(extensionId))
    .replaceAll("__FILL_EXTENSION_ID__", escapeShellDoubleQuoted(extensionId))
    .replaceAll("__ABSOLUTE_RELIC_PATH__", escapeShellDoubleQuoted(relicPath))
    .replaceAll("__BUN_BIN_DIR__", escapeShellDoubleQuoted(bunBinDir));
}

export function renderManifestTemplate(
  template: string,
  origin: string,
  wrapperPath: string,
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(template);
  } catch {
    throw new BrowserInstallError("Invalid browser host manifest template.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new BrowserInstallError("Invalid browser host manifest template.");
  }
  return `${JSON.stringify(
    {
      ...(parsed as Record<string, unknown>),
      path: wrapperPath,
      allowed_origins: [origin],
    },
    null,
    2,
  )}\n`;
}

function windowsWrapperContent(
  spec: HostSpec,
  extensionId: string,
  relicPath: string,
  bunBinDir: string,
): string {
  const lines = [
    "@echo off",
    "setlocal",
    `set "${spec.envVar}=${batchValue(extensionId)}"`,
    ...Object.entries(spec.extraEnv).map(([key, value]) => `set "${key}=${batchValue(value)}"`),
    `set "PATH=${batchValue(bunBinDir)};%PATH%"`,
    `"${batchValue(relicPath)}" ${spec.command} %* 2>NUL`,
    "exit /b %ERRORLEVEL%",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

function templateDirs(kind: BrowserHostKind): string[] {
  const dirs = [join(import.meta.dir, "..", "..", "browser-extension", "native-host")];
  if (kind === "fill") {
    // Older checkouts kept the Fill templates in apps/browser-fill.
    dirs.push(join(import.meta.dir, "..", "..", "browser-fill", "native-host"));
  }
  return dirs;
}

async function readTemplateFile(kind: BrowserHostKind, filename: string): Promise<string | null> {
  for (const dir of templateDirs(kind)) {
    try {
      return await readFile(join(dir, filename), "utf8");
    } catch {
      // Try the next location.
    }
  }
  return null;
}

export async function loadHostTemplates(): Promise<Record<BrowserHostKind, HostTemplates>> {
  const templates = {} as Record<BrowserHostKind, HostTemplates>;
  await Promise.all(
    HOST_KINDS.map(async (kind) => {
      const spec = HOSTS[kind];
      const [manifest, wrapper] = await Promise.all([
        readTemplateFile(kind, spec.manifestTemplate),
        readTemplateFile(kind, spec.wrapperTemplate),
      ]);
      templates[kind] = {
        manifest: manifest ?? FALLBACK_TEMPLATES[kind].manifest,
        wrapper: wrapper ?? FALLBACK_TEMPLATES[kind].wrapper,
      };
    }),
  );
  return templates;
}

export interface HostInstallPlan {
  kind: BrowserHostKind;
  wrapperDir: string;
  directories: string[];
  wrapper: { path: string; content: string; mode: number | null };
  manifests: { path: string; content: string }[];
  registry: { key: string; value: string }[];
}

export interface BuildInstallPlanOptions {
  platform: NodeJS.Platform;
  home: string;
  extensionId: string;
  relicPath: string;
  bunBinDir: string;
  templates?: Partial<Record<BrowserHostKind, HostTemplates>>;
}

export function buildInstallPlan(options: BuildInstallPlanOptions): HostInstallPlan[] {
  const { platform, home, extensionId, relicPath, bunBinDir } = options;
  assertSupportedPlatform(platform);
  const origin = resolveAllowedOrigin(extensionId);
  if (!origin) throw new BrowserInstallError("Extension ID must be 32 letters from a to p.");

  return HOST_KINDS.map((kind) => {
    const spec = HOSTS[kind];
    const templates = options.templates?.[kind] ?? FALLBACK_TEMPLATES[kind];
    const wrapperDir = joinPath(platform, home, ".relic", spec.wrapperDir);
    const wrapperPath = joinPath(
      platform,
      wrapperDir,
      platform === "win32" ? `${spec.wrapperBase}.bat` : spec.wrapperBase,
    );
    const manifest = renderManifestTemplate(templates.manifest, origin, wrapperPath);

    if (platform === "win32") {
      const manifestPath = joinPath(platform, wrapperDir, spec.manifestName);
      return {
        kind,
        wrapperDir,
        directories: [],
        wrapper: {
          path: wrapperPath,
          content: windowsWrapperContent(spec, extensionId, relicPath, bunBinDir),
          mode: null,
        },
        manifests: [{ path: manifestPath, content: manifest }],
        registry: BROWSERS.map((target) => ({
          key: windowsRegistryKey(target, spec.hostName),
          value: manifestPath,
        })),
      };
    }

    const directories: string[] = [];
    const manifests = BROWSERS.map((target) => {
      const segments = platform === "darwin" ? target.darwin : target.linux;
      const dir = joinPath(platform, home, ...segments);
      directories.push(dir);
      return { path: joinPath(platform, dir, spec.manifestName), content: manifest };
    });

    return {
      kind,
      wrapperDir,
      directories,
      wrapper: {
        path: wrapperPath,
        content: renderWrapperTemplate(templates.wrapper, extensionId, relicPath, bunBinDir),
        mode: 0o700,
      },
      manifests,
      registry: [],
    };
  });
}

export interface HostUninstallPlan {
  kind: BrowserHostKind;
  wrapperDir: string;
  files: string[];
  registryKeys: string[];
}

export function buildUninstallPlan(platform: NodeJS.Platform, home: string): HostUninstallPlan[] {
  assertSupportedPlatform(platform);
  return HOST_KINDS.map((kind) => {
    const spec = HOSTS[kind];
    const wrapperDir = joinPath(platform, home, ".relic", spec.wrapperDir);
    const wrapperPath = joinPath(
      platform,
      wrapperDir,
      platform === "win32" ? `${spec.wrapperBase}.bat` : spec.wrapperBase,
    );

    if (platform === "win32") {
      return {
        kind,
        wrapperDir,
        files: [wrapperPath, joinPath(platform, wrapperDir, spec.manifestName)],
        registryKeys: BROWSERS.map((target) => windowsRegistryKey(target, spec.hostName)),
      };
    }

    const files = [wrapperPath];
    for (const target of BROWSERS) {
      const segments = platform === "darwin" ? target.darwin : target.linux;
      files.push(joinPath(platform, home, ...segments, spec.manifestName));
    }
    return { kind, wrapperDir, files, registryKeys: [] };
  });
}

export interface BrowserInstallIO {
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<void>;
  writeFile(path: string, content: string, options?: { mode?: number }): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
  exists(path: string): Promise<boolean>;
  rm(path: string): Promise<void>;
  rmdir(path: string): Promise<boolean>;
  exec(file: string, args: string[]): Promise<{ exitCode: number; stderr?: string }>;
}

const defaultIO: BrowserInstallIO = {
  async mkdir(path, options) {
    await mkdir(path, options);
  },
  async writeFile(path, content, options) {
    await writeFile(path, content, options);
  },
  async chmod(path, mode) {
    await chmod(path, mode);
  },
  async exists(path) {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  },
  async rm(path) {
    await rm(path, { force: true });
  },
  async rmdir(path) {
    try {
      await rmdir(path);
      return true;
    } catch {
      return false;
    }
  },
  async exec(file, args) {
    const proc = Bun.spawn([file, ...args], { stdout: "ignore", stderr: "pipe" });
    const stderr = await new Response(proc.stderr).text();
    return { exitCode: await proc.exited, stderr };
  },
};

export async function applyInstallPlan(
  plans: HostInstallPlan[],
  io: BrowserInstallIO = defaultIO,
): Promise<string[]> {
  const written: string[] = [];

  for (const plan of plans) {
    await io.mkdir(plan.wrapperDir, {
      recursive: true,
      ...(plan.wrapper.mode !== null ? { mode: plan.wrapper.mode } : {}),
    });
    if (plan.wrapper.mode !== null) await io.chmod(plan.wrapperDir, plan.wrapper.mode);

    for (const dir of plan.directories) {
      await io.mkdir(dir, { recursive: true });
    }

    await io.writeFile(
      plan.wrapper.path,
      plan.wrapper.content,
      plan.wrapper.mode !== null ? { mode: plan.wrapper.mode } : undefined,
    );
    if (plan.wrapper.mode !== null) await io.chmod(plan.wrapper.path, plan.wrapper.mode);
    written.push(plan.wrapper.path);

    for (const manifest of plan.manifests) {
      await io.writeFile(manifest.path, manifest.content);
      written.push(manifest.path);
    }

    for (const entry of plan.registry) {
      const result = await io.exec("reg.exe", [
        "add",
        entry.key,
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        entry.value,
        "/f",
      ]);
      if (result.exitCode !== 0) {
        throw new BrowserInstallError(
          `Could not write registry key ${entry.key}${result.stderr ? `: ${result.stderr.trim()}` : ""}`,
        );
      }
      written.push(entry.key);
    }
  }

  return written;
}

export async function applyUninstallPlan(
  plans: HostUninstallPlan[],
  io: BrowserInstallIO = defaultIO,
): Promise<string[]> {
  const removed: string[] = [];

  for (const plan of plans) {
    for (const file of plan.files) {
      if (!(await io.exists(file))) continue;
      await io.rm(file);
      removed.push(file);
    }

    for (const key of plan.registryKeys) {
      const result = await io.exec("reg.exe", ["delete", key, "/f"]);
      if (result.exitCode === 0) removed.push(key);
    }

    if ((await io.exists(plan.wrapperDir)) && (await io.rmdir(plan.wrapperDir))) {
      removed.push(plan.wrapperDir);
    }
  }

  return removed;
}

export interface BrowserInstallDeps {
  platform?: NodeJS.Platform;
  home?: string;
  which?: (command: string) => string | null;
  relicPath?: string;
  bunBinDir?: string;
  defaultExtensionId?: string;
  io?: BrowserInstallIO;
  templates?: Partial<Record<BrowserHostKind, HostTemplates>>;
}

export type BrowserUninstallDeps = Pick<BrowserInstallDeps, "platform" | "home" | "io">;

function resolveRelicPath(which: (command: string) => string | null): string {
  if (isCompiledBinaryPath(import.meta.dir)) return process.execPath;
  const onPath = which("relic");
  if (onPath) return onPath;
  throw new BrowserInstallError(
    "Could not find the `relic` command on PATH. Run this from an installed Relic CLI.",
  );
}

function resolveBunBinDir(
  which: (command: string) => string | null,
  platform: NodeJS.Platform,
  relicPath: string,
): string {
  const bun = which("bun");
  if (bun) return dirOf(platform, bun);
  return platform === "win32" ? dirOf(platform, relicPath) : "/usr/bin";
}

export async function installBrowserHosts(
  options: { extensionId?: string },
  deps: BrowserInstallDeps = {},
): Promise<{ extensionId: string; written: string[] }> {
  const platform = deps.platform ?? process.platform;
  assertSupportedPlatform(platform);
  const extensionId = options.extensionId ?? deps.defaultExtensionId ?? PUBLISHED_EXTENSION_ID;
  if (!resolveAllowedOrigin(extensionId)) {
    if (options.extensionId === undefined && extensionId === "") {
      throw new BrowserInstallError(
        "No published extension ID is configured. Pass --extension-id <32-letter-id>.",
      );
    }
    throw new BrowserInstallError("Extension ID must be 32 letters from a to p.");
  }

  const home = deps.home ?? homedir();
  const which = deps.which ?? ((command: string) => Bun.which(command));
  const relicPath = deps.relicPath ?? resolveRelicPath(which);
  const bunBinDir = deps.bunBinDir ?? resolveBunBinDir(which, platform, relicPath);
  const templates = deps.templates ?? (await loadHostTemplates());
  const plans = buildInstallPlan({
    platform,
    home,
    extensionId,
    relicPath,
    bunBinDir,
    templates,
  });
  const written = await applyInstallPlan(plans, deps.io);
  return { extensionId, written };
}

export async function uninstallBrowserHosts(
  deps: BrowserUninstallDeps = {},
): Promise<{ removed: string[] }> {
  const platform = deps.platform ?? process.platform;
  const home = deps.home ?? homedir();
  const plans = buildUninstallPlan(platform, home);
  const removed = await applyUninstallPlan(plans, deps.io);
  return { removed };
}
