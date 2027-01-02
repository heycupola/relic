import { basename, join } from "node:path";
import { findRepoRoot, gitText, runGit, splitNul } from "../guard/git";
import type { PolicyFiles } from "./compare";

export class PolicyFilesError extends Error {
  override name = "PolicyFilesError";
}

// On macOS and Windows, `Relic.toml` is the same file to the CLI.
const isPolicyFile = (path: string) => basename(path).toLowerCase() === "relic.toml";

async function resolveCommit(root: string, ref: string): Promise<string> {
  const result = ref.startsWith("-")
    ? null
    : await runGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
        cwd: root,
        allowFailure: true,
      });
  if (result?.exitCode !== 0) {
    throw new PolicyFilesError(
      `Git can't find the commit ${JSON.stringify(ref)}. In CI, fetch the whole history, for example with \`fetch-depth: 0\` in actions/checkout.`,
    );
  }
  return result.stdout.toString("utf-8").trim();
}

async function filesAt(root: string, commit: string): Promise<PolicyFiles> {
  const paths = splitNul(await gitText(["ls-tree", "-r", "-z", "--name-only", commit], root));
  const files = new Map<string, string>();
  for (const path of paths.filter(isPolicyFile)) {
    files.set(path, await gitText(["show", `${commit}:${path}`], root));
  }
  return files;
}

async function filesOnDisk(root: string): Promise<PolicyFiles> {
  const list = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
  const files = new Map<string, string>();
  for (const path of new Set(splitNul(await gitText(list, root)).filter(isPolicyFile))) {
    const file = Bun.file(join(root, path));
    if (await file.exists()) files.set(path, await file.text());
  }
  return files;
}

/**
 * The relic.toml files before and after a change. Before is the commit where the change left
 * the base, as in a pull request. After is `head`, or the files on disk without one.
 */
export async function readPolicyFiles(options: {
  cwd: string;
  base: string;
  head?: string;
}): Promise<{ before: PolicyFiles; after: PolicyFiles }> {
  const root = await findRepoRoot(options.cwd).catch(() => null);
  if (!root) throw new PolicyFilesError("This folder is not in a Git repository.");
  const base = await resolveCommit(root, options.base);
  const head = await resolveCommit(root, options.head ?? "HEAD");
  const merge = await runGit(["merge-base", base, head], { cwd: root, allowFailure: true });
  if (merge.exitCode !== 0) {
    throw new PolicyFilesError(
      "Git can't find where this change left the base. In CI, fetch the whole history, for example with `fetch-depth: 0` in actions/checkout.",
    );
  }
  const before = await filesAt(root, merge.stdout.toString("utf-8").trim());
  const after = options.head ? await filesAt(root, head) : await filesOnDisk(root);
  return { before, after };
}
