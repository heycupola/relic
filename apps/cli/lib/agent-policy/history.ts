import { stat } from "node:fs/promises";
import { dirname, relative } from "node:path";
import type { AgentPolicy } from "../../mcp/policy";
import { findRepoRoot, runGit } from "../guard/git";
import { parsePolicyText } from "./toml-edit";

/** What relic.toml said from a point in time until the next version. */
export interface PolicyVersion {
  from: number;
  /** Null when the file was missing or not valid. */
  policy: AgentPolicy | null;
}

function readPolicy(text: string): AgentPolicy | null {
  try {
    return parsePolicyText(text);
  } catch {
    return null;
  }
}

/**
 * The versions of relic.toml that were in force since `since`, oldest first. Git knows the
 * committed ones. Without Git, or with changes that are not committed, the time of the file counts.
 */
export async function readPolicyHistory(
  configPath: string,
  text: string,
  since: number,
): Promise<PolicyVersion[]> {
  const current = { from: (await stat(configPath)).mtimeMs, policy: readPolicy(text) };
  const root = await findRepoRoot(dirname(configPath)).catch(() => null);
  if (!root) return [current];

  const path = relative(root, configPath).replaceAll("\\", "/");
  // The first parent is the branch itself, so a merged change counts from its merge.
  const log = await runGit(
    ["log", "--first-parent", "--format=%H %ct", "--", `:(top,literal)${path}`],
    { cwd: root, allowFailure: true },
  );
  const commits = log.exitCode === 0 ? log.stdout.toString("utf-8").split("\n") : [];
  const versions: PolicyVersion[] = [];
  let newest: string | undefined;
  for (const line of commits) {
    const [hash, seconds] = line.split(" ");
    if (!hash || !seconds) continue;
    const blob = await runGit(["show", `${hash}:${path}`], { cwd: root, allowFailure: true });
    const content = blob.exitCode === 0 ? blob.stdout.toString("utf-8") : null;
    if (versions.length === 0) newest = content ?? undefined;
    const from = Number(seconds) * 1000;
    versions.push({ from, policy: content === null ? null : readPolicy(content) });
    if (from <= since) break;
  }
  versions.reverse();
  const last = versions.at(-1);
  // Git can check a file out with other line endings than it stores.
  const same = newest?.replaceAll("\r\n", "\n") === text.replaceAll("\r\n", "\n");
  if (!last || !same) {
    versions.push({ ...current, from: Math.max(current.from, last?.from ?? 0) });
  }
  return versions;
}

/** The path of the file for a diff that can be applied from the root of the repository. */
export async function repoPath(configPath: string): Promise<string> {
  const root = await findRepoRoot(dirname(configPath)).catch(() => null);
  return root ? relative(root, configPath).replaceAll("\\", "/") : "relic.toml";
}
