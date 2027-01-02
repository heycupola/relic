import type { SecretPatterns } from "../guard/patterns";
import { groupMatchesByLine, TextScanner, type LineFinding } from "./text";
import { isBinaryData, isZip, readZipEntries } from "./zip";

export const DEFAULT_COMMIT_LIMIT = 30;
export const DEFAULT_RUN_LIMIT = 10;
const GITHUB_API_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_LOG_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_LOG_ENTRY_BYTES = 50 * 1024 * 1024;
const COMMIT_DETAIL_CONCURRENCY = 5;

export class GitHubScanError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "GitHubScanError";
  }
}

export interface GitHubRepo {
  owner: string;
  name: string;
  slug: string;
}

export function parseRepoSlug(input: string): GitHubRepo {
  const trimmed = input.trim();
  const match = /^([\w.-]+)\/([\w.-]+)$/.exec(trimmed);
  if (!match) {
    throw new GitHubScanError(`Invalid --repo "${input}". Use the owner/name format.`);
  }
  const owner = match[1]!;
  const name = match[2]!;
  return { owner, name, slug: `${owner}/${name}` };
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface GitHubScanDeps {
  fetch: FetchLike;
  env: Record<string, string | undefined>;
  exec?: (command: string[]) => Promise<{ stdout: string; exitCode: number }>;
  apiBaseUrl?: string;
}

async function defaultExec(command: string[]): Promise<{ stdout: string; exitCode: number }> {
  try {
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return { stdout, exitCode };
  } catch {
    return { stdout: "", exitCode: 1 };
  }
}

export async function resolveGitHubToken(deps: GitHubScanDeps): Promise<string> {
  const fromEnv = deps.env.GITHUB_TOKEN?.trim() || deps.env.GH_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  const result = await (deps.exec ?? defaultExec)(["gh", "auth", "token"]);
  const token = result.exitCode === 0 ? result.stdout.trim() : "";
  if (token) return token;

  throw new GitHubScanError(
    "No GitHub token found. Set GITHUB_TOKEN (or GH_TOKEN), or run `gh auth login` first.",
  );
}

function apiBaseUrl(deps: GitHubScanDeps): string {
  const raw = deps.apiBaseUrl ?? deps.env.GITHUB_API_URL ?? GITHUB_API_URL;
  return raw.replace(/\/+$/, "");
}

function apiHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "relic-cli",
  };
}

async function safeFetch(
  deps: GitHubScanDeps,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    return await deps.fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new GitHubScanError(`Could not reach GitHub: ${message}`);
  }
}

async function githubRequest(
  deps: GitHubScanDeps,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(apiHeaders(token))) headers.set(name, value);
  return safeFetch(deps, `${apiBaseUrl(deps)}${path}`, { ...init, headers });
}

async function responseDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return "";
    try {
      const data = JSON.parse(text) as { message?: unknown };
      if (typeof data.message === "string") return data.message.slice(0, 200);
    } catch {
      // not JSON
    }
    return text.replace(/\s+/g, " ").slice(0, 200);
  } catch {
    return "";
  }
}

async function githubError(response: Response): Promise<GitHubScanError> {
  const detail = await responseDetail(response);
  if (response.status === 401) {
    return new GitHubScanError(
      "GitHub rejected the token (HTTP 401). Check GITHUB_TOKEN or run `gh auth login`.",
      401,
    );
  }
  if (response.status === 403) {
    if (response.headers.get("x-ratelimit-remaining") === "0") {
      return new GitHubScanError("GitHub API rate limit reached. Try again later.", 403);
    }
    return new GitHubScanError(
      `GitHub denied the request (HTTP 403)${detail ? `: ${detail}` : ""}. Check the token's repository permissions.`,
      403,
    );
  }
  if (response.status === 404) {
    return new GitHubScanError(
      `GitHub resource not found (HTTP 404)${detail ? `: ${detail}` : ""}. Check --repo and the token's access.`,
      404,
    );
  }
  return new GitHubScanError(
    `GitHub API request failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}.`,
    response.status,
  );
}

export async function githubJson<T>(deps: GitHubScanDeps, token: string, path: string): Promise<T> {
  const response = await githubRequest(deps, token, path);
  if (!response.ok) throw await githubError(response);
  return (await response.json()) as T;
}

interface GitHubCommitListItem {
  sha?: string;
}

interface GitHubCommitFile {
  filename?: string;
  status?: string;
  patch?: string;
}

interface GitHubCommitDetail {
  files?: GitHubCommitFile[];
}

export interface CommitPatchFile {
  sha: string;
  file: string;
  patch: string;
}

export interface CommitFetchResult {
  scannedCommits: number;
  files: CommitPatchFile[];
  skippedFiles: number;
  warnings: string[];
}

export async function fetchGitHubCommitPatches(
  repo: GitHubRepo,
  options: { token: string; limit: number; deps: GitHubScanDeps },
): Promise<CommitFetchResult> {
  const { token, limit, deps } = options;
  const result: CommitFetchResult = {
    scannedCommits: 0,
    files: [],
    skippedFiles: 0,
    warnings: [],
  };
  if (limit <= 0) return result;

  const shas: string[] = [];
  const perPage = Math.min(limit, 100);
  const maxPages = Math.ceil(limit / perPage) + 1;
  for (let page = 1; page <= maxPages && shas.length < limit; page++) {
    const data = await githubJson<GitHubCommitListItem[]>(
      deps,
      token,
      `/repos/${repo.owner}/${repo.name}/commits?per_page=${perPage}&page=${page}`,
    );
    if (!Array.isArray(data) || data.length === 0) break;
    for (const item of data) {
      if (typeof item?.sha === "string" && item.sha) shas.push(item.sha);
      if (shas.length >= limit) break;
    }
    if (data.length < perPage) break;
  }

  for (let index = 0; index < shas.length; index += COMMIT_DETAIL_CONCURRENCY) {
    const batch = shas.slice(index, index + COMMIT_DETAIL_CONCURRENCY);
    const details = await Promise.all(
      batch.map(async (sha) => {
        try {
          return {
            sha,
            detail: await githubJson<GitHubCommitDetail>(
              deps,
              token,
              `/repos/${repo.owner}/${repo.name}/commits/${sha}`,
            ),
            warning: undefined,
          };
        } catch (err) {
          if (err instanceof GitHubScanError && err.status === 404) {
            return { sha, detail: null, warning: `could not read commit ${sha.slice(0, 7)}` };
          }
          throw err;
        }
      }),
    );

    for (const entry of details) {
      if (entry.warning) result.warnings.push(entry.warning);
      if (!entry.detail) continue;
      result.scannedCommits++;
      for (const file of entry.detail.files ?? []) {
        if (file.status === "removed") continue;
        if (typeof file.filename !== "string" || !file.filename) continue;
        if (typeof file.patch !== "string" || file.patch.length === 0) {
          result.skippedFiles++;
          continue;
        }
        result.files.push({ sha: entry.sha, file: file.filename, patch: file.patch });
      }
    }
  }

  return result;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export interface PatchChunk {
  text: string;
  startLine: number;
}

/** Splits a GitHub file patch into contiguous added-line chunks with new-file line numbers. */
export function parseGitHubPatch(patch: string): PatchChunk[] {
  const chunks: PatchChunk[] = [];
  let buffer: string[] = [];
  let bufferStart = 0;
  let newLine = 0;
  let inHunk = false;

  const flush = () => {
    if (buffer.length === 0) return;
    chunks.push({ text: buffer.join("\n"), startLine: bufferStart });
    buffer = [];
  };

  for (const line of patch.split("\n")) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      flush();
      inHunk = true;
      newLine = Number(header[1]);
      continue;
    }
    if (!inHunk) continue;

    if (line.startsWith("+")) {
      if (buffer.length === 0) bufferStart = newLine;
      buffer.push(line.slice(1));
      newLine++;
    } else if (line.startsWith(" ")) {
      flush();
      newLine++;
    } else if (line.startsWith("-") || line.startsWith("\\")) {
      flush();
    } else {
      flush();
    }
  }
  flush();

  return chunks;
}

interface GitHubWorkflowRun {
  id?: number;
  name?: string | null;
  display_title?: string | null;
  status?: string | null;
}

interface GitHubRunsResponse {
  workflow_runs?: GitHubWorkflowRun[];
}

export interface RunLogEntry {
  runId: number;
  runName: string;
  entry: string;
  text: string;
}

export interface RunLogFetchResult {
  scannedRuns: number;
  entries: RunLogEntry[];
  skippedRuns: number;
  warnings: string[];
}

function runLabel(run: GitHubWorkflowRun, runId: number): string {
  return run.name?.trim() || run.display_title?.trim() || `run ${runId}`;
}

function decodeLogText(data: Uint8Array): string | null {
  if (isBinaryData(data)) return null;
  return new TextDecoder("utf-8").decode(data);
}

async function downloadRunLogs(
  repo: GitHubRepo,
  runId: number,
  options: { token: string; deps: GitHubScanDeps },
): Promise<Response> {
  const { token, deps } = options;
  const path = `/repos/${repo.owner}/${repo.name}/actions/runs/${runId}/logs`;
  const response = await githubRequest(deps, token, path, { redirect: "manual" });
  if (response.status < 300 || response.status >= 400) return response;

  const location = response.headers.get("location");
  if (!location) return response;

  const base = apiBaseUrl(deps);
  const target = new URL(location, base);
  const headers = new Headers({ "User-Agent": "relic-cli" });
  if (target.origin === new URL(base).origin) {
    for (const [name, value] of Object.entries(apiHeaders(token))) headers.set(name, value);
  }
  return safeFetch(deps, target.toString(), { headers, redirect: "follow" });
}

export async function fetchGitHubRunLogs(
  repo: GitHubRepo,
  options: { token: string; limit: number; deps: GitHubScanDeps },
): Promise<RunLogFetchResult> {
  const { token, limit, deps } = options;
  const result: RunLogFetchResult = {
    scannedRuns: 0,
    entries: [],
    skippedRuns: 0,
    warnings: [],
  };
  if (limit <= 0) return result;

  const runs: GitHubWorkflowRun[] = [];
  const perPage = Math.min(limit, 100);
  const maxPages = Math.ceil(limit / perPage) + 1;
  for (let page = 1; page <= maxPages && runs.length < limit; page++) {
    const data = await githubJson<GitHubRunsResponse>(
      deps,
      token,
      `/repos/${repo.owner}/${repo.name}/actions/runs?per_page=${perPage}&page=${page}`,
    );
    const pageRuns = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
    if (pageRuns.length === 0) break;
    for (const run of pageRuns) {
      runs.push(run);
      if (runs.length >= limit) break;
    }
    if (pageRuns.length < perPage) break;
  }

  for (const run of runs) {
    if (typeof run.id !== "number") continue;
    const runId = run.id;
    if (run.status && run.status !== "completed") {
      result.skippedRuns++;
      continue;
    }

    let response: Response;
    try {
      response = await downloadRunLogs(repo, runId, { token, deps });
    } catch (err) {
      result.skippedRuns++;
      result.warnings.push(
        `could not download logs for run ${runId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    if (response.status === 404 || response.status === 410) {
      result.skippedRuns++;
      result.warnings.push(`logs unavailable or expired for run ${runId}`);
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw await githubError(response);
    }
    if (!response.ok) {
      result.skippedRuns++;
      result.warnings.push(`logs request failed for run ${runId} (HTTP ${response.status})`);
      continue;
    }

    const declaredSize = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredSize) && declaredSize > MAX_LOG_ARCHIVE_BYTES) {
      result.skippedRuns++;
      result.warnings.push(`logs for run ${runId} exceed the size limit`);
      continue;
    }

    let buffer: Uint8Array;
    try {
      buffer = new Uint8Array(await response.arrayBuffer());
    } catch (err) {
      result.skippedRuns++;
      result.warnings.push(
        `could not read logs for run ${runId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
    if (buffer.length > MAX_LOG_ARCHIVE_BYTES) {
      result.skippedRuns++;
      result.warnings.push(`logs for run ${runId} exceed the size limit`);
      continue;
    }

    const name = runLabel(run, runId);
    result.scannedRuns++;

    if (!isZip(buffer)) {
      const text = decodeLogText(buffer);
      if (text !== null)
        result.entries.push({ runId, runName: name, entry: `run-${runId}.log`, text });
      continue;
    }

    try {
      const zipEntries = await readZipEntries(buffer, { maxEntryBytes: MAX_LOG_ENTRY_BYTES });
      for (const entry of zipEntries) {
        const text = decodeLogText(entry.data);
        if (text === null) continue;
        result.entries.push({ runId, runName: name, entry: entry.name, text });
      }
    } catch (err) {
      result.skippedRuns++;
      result.warnings.push(
        `could not read logs archive for run ${runId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return result;
}

export type GitHubFinding =
  | ({ type: "commit"; sha: string; file: string } & LineFinding)
  | ({ type: "log"; runId: number; runName: string; entry: string } & LineFinding);

export interface GitHubScanResult {
  repo: string;
  scanned: {
    commits: number;
    runs: number;
    logEntries: number;
    skippedFiles: number;
    skippedRuns: number;
  };
  findings: GitHubFinding[];
  warnings: string[];
}

export interface GitHubScanOptions {
  repo: GitHubRepo;
  token: string;
  commitLimit: number;
  runLimit: number;
  patterns: SecretPatterns;
  deps: GitHubScanDeps;
  onProgress?: (message: string) => void;
}

export async function scanGitHubRepository(options: GitHubScanOptions): Promise<GitHubScanResult> {
  const { repo, token, commitLimit, runLimit, patterns, deps, onProgress } = options;
  const findings: GitHubFinding[] = [];
  const warnings: string[] = [];
  const scanner = new TextScanner(patterns);

  onProgress?.("Fetching commits...");
  const commitData = await fetchGitHubCommitPatches(repo, { token, limit: commitLimit, deps });
  warnings.push(...commitData.warnings);
  for (const file of commitData.files) {
    for (const chunk of parseGitHubPatch(file.patch)) {
      const matches = scanner.scan(chunk.text, { startLine: chunk.startLine });
      for (const finding of groupMatchesByLine(matches)) {
        findings.push({ type: "commit", sha: file.sha, file: file.file, ...finding });
      }
    }
  }

  onProgress?.("Fetching Actions logs...");
  const logData = await fetchGitHubRunLogs(repo, { token, limit: runLimit, deps });
  warnings.push(...logData.warnings);
  for (const entry of logData.entries) {
    const matches = scanner.scan(entry.text);
    for (const finding of groupMatchesByLine(matches)) {
      findings.push({
        type: "log",
        runId: entry.runId,
        runName: entry.runName,
        entry: entry.entry,
        ...finding,
      });
    }
  }

  return {
    repo: repo.slug,
    scanned: {
      commits: commitData.scannedCommits,
      runs: logData.scannedRuns,
      logEntries: logData.entries.length,
      skippedFiles: commitData.skippedFiles,
      skippedRuns: logData.skippedRuns,
    },
    findings,
    warnings,
  };
}
