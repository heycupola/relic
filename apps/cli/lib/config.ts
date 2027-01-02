import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, parse as parsePath, resolve } from "node:path";
import { parse, stringify } from "smol-toml";

const CONFIG_FILE = "relic.toml";
const RELIC_DIR = ".relic";
const CACHE_DB = "cache.db";

export interface GuardConfig {
  allow?: string[];
  min_length?: number;
}

export interface RelicConfig {
  project_id: string;
  check?: {
    ignore?: string[];
  };
  guard?: GuardConfig;
  /** Targets `relic rotate --push` pushes to after saving a new version. */
  push?: {
    targets?: string[];
  };
  /** Validated by `parseProfiles` in `lib/profiles.ts`. */
  profiles?: unknown;
  /** Validated by `parseAgentPolicy` in `mcp/policy.ts`. */
  agent?: unknown;
}

export interface ConfigResult {
  config: RelicConfig;
  configPath: string;
  rootDir: string;
}

export async function loadConfig(dir?: string): Promise<ConfigResult | null> {
  const targetDir = dir ?? process.cwd();
  const configPath = join(targetDir, CONFIG_FILE);

  try {
    const file = Bun.file(configPath);
    if (!(await file.exists())) {
      return null;
    }
    const content = await file.text();
    const config = parse(content) as unknown as RelicConfig;

    return {
      config,
      configPath,
      rootDir: targetDir,
    };
  } catch {
    return null;
  }
}

export async function saveConfig(config: RelicConfig, dir?: string): Promise<string> {
  const targetDir = dir ?? process.cwd();
  const configPath = join(targetDir, CONFIG_FILE);

  const content = stringify(config);
  await Bun.write(configPath, content);

  return configPath;
}

/** The nearest relic.toml can't be read, or isn't valid TOML. It never repeats the content. */
export class BrokenConfigError extends Error {
  override name = "BrokenConfigError";
}

/**
 * Finds the nearest relic.toml like `findConfig`, but throws when that file is broken. Use it
 * where a missing file allows more than the file would, such as for the agent policy.
 */
export async function findConfigStrict(startDir?: string): Promise<ConfigResult | null> {
  let currentDir = resolve(startDir ?? process.cwd());
  const root = parsePath(currentDir).root;
  const home = resolve(homedir());

  while (currentDir !== root) {
    const configPath = join(currentDir, CONFIG_FILE);

    const file = Bun.file(configPath);
    if (await file.exists()) {
      try {
        const content = await file.text();
        const config = parse(content) as unknown as RelicConfig;
        return { config, configPath, rootDir: currentDir };
      } catch {
        throw new BrokenConfigError("relic.toml can't be read or is not valid TOML");
      }
    }

    if (home && currentDir === home) {
      return null;
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  return null;
}

export async function findConfig(startDir?: string): Promise<ConfigResult | null> {
  try {
    return await findConfigStrict(startDir);
  } catch (err) {
    if (err instanceof BrokenConfigError) return null;
    throw err;
  }
}

export async function configExists(dir?: string): Promise<boolean> {
  const targetDir = dir ?? process.cwd();
  const configPath = join(targetDir, CONFIG_FILE);
  const file = Bun.file(configPath);
  return file.exists();
}

export function createConfig(projectId: string): RelicConfig {
  return {
    project_id: projectId,
  };
}

export function getConfigFilePath(): string {
  return CONFIG_FILE;
}

export function getRelicDir(rootDir: string): string {
  return join(rootDir, RELIC_DIR);
}

export function getCacheDbPath(rootDir: string): string {
  return join(rootDir, RELIC_DIR, CACHE_DB);
}

/** Creates `.relic/` (idempotent) with a `.gitignore` that keeps the cache out of version control. */
export async function createRelicDir(dir?: string): Promise<string> {
  const targetDir = dir ?? process.cwd();
  const relicDir = join(targetDir, RELIC_DIR);
  await mkdir(relicDir, { recursive: true });
  const gitignore = Bun.file(join(relicDir, ".gitignore"));
  if (!(await gitignore.exists())) {
    await Bun.write(gitignore, "*\n");
  }
  return relicDir;
}

export async function findRelicDir(startDir?: string): Promise<string | null> {
  const configResult = await findConfig(startDir);
  if (!configResult) return null;
  return getRelicDir(configResult.rootDir);
}
