import { describe, expect, test } from "bun:test";
import { buildSecretPatterns } from "../guard/patterns";
import {
  type FetchLike,
  fetchGitHubCommitPatches,
  type GitHubScanDeps,
  GitHubScanError,
  parseGitHubPatch,
  parseRepoSlug,
  resolveGitHubToken,
  scanGitHubRepository,
} from "./github";
import { buildZip } from "./test-zip";

const STRIPE_KEY = "[REDACTED:stripe-secret-token]";
const DB_PASSWORD = "[REDACTED:password]";

const PATTERNS = buildSecretPatterns([
  { key: "STRIPE_KEY", value: STRIPE_KEY, environment: "production" },
  { key: "DB_PASSWORD", value: DB_PASSWORD, environment: "production" },
]);

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function mockGitHub(
  routes: Record<string, (request: RecordedRequest) => Response | Promise<Response>>,
) {
  const requests: RecordedRequest[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const request: RecordedRequest = {
      url,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(headers.entries()),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    requests.push(request);
    const route = routes[url];
    if (!route) return new Response("not found", { status: 404 });
    return route(request);
  };
  const deps: GitHubScanDeps = {
    fetch: fetchImpl,
    env: { GITHUB_TOKEN: "test-token" },
    apiBaseUrl: "https://api.github.test",
  };
  return { deps, requests };
}

const PATCH = [
  "@@ -1,3 +1,4 @@",
  " import x",
  `+const stripe = "${STRIPE_KEY}";`,
  " export y",
  "@@ -10,2 +11,3 @@",
  " context",
  `+const db = "${DB_PASSWORD}";`,
].join("\n");

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("parseRepoSlug", () => {
  test("accepts owner/name and rejects other formats", () => {
    expect(parseRepoSlug(" acme/web ")).toEqual({ owner: "acme", name: "web", slug: "acme/web" });
    for (const input of ["acme", "acme/web/extra", "acme web/repo", ""]) {
      expect(() => parseRepoSlug(input)).toThrow(GitHubScanError);
    }
  });
});

describe("parseGitHubPatch", () => {
  test("maps added lines to new-file line numbers across hunks", () => {
    expect(parseGitHubPatch(PATCH)).toEqual([
      { text: `const stripe = "${STRIPE_KEY}";`, startLine: 2 },
      { text: `const db = "${DB_PASSWORD}";`, startLine: 12 },
    ]);
  });

  test("groups contiguous added lines and ignores removed lines", () => {
    const patch = [
      "@@ -1,4 +1,4 @@",
      " context",
      "-old line",
      "+new one",
      "+new two",
      " tail",
    ].join("\n");

    expect(parseGitHubPatch(patch)).toEqual([{ text: "new one\nnew two", startLine: 2 }]);
  });
});

describe("resolveGitHubToken", () => {
  test("uses environment tokens before gh", async () => {
    const deps = mockGitHub({}).deps;
    expect(await resolveGitHubToken({ ...deps, env: { GITHUB_TOKEN: "a", GH_TOKEN: "b" } })).toBe(
      "a",
    );
    expect(await resolveGitHubToken({ ...deps, env: { GH_TOKEN: "b" } })).toBe("b");
  });

  test("falls back to gh auth token", async () => {
    const deps = mockGitHub({}).deps;
    const token = await resolveGitHubToken({
      ...deps,
      env: {},
      exec: async () => ({ stdout: "gh-token\n", exitCode: 0 }),
    });
    expect(token).toBe("gh-token");
  });

  test("explains how to authenticate when no token is available", async () => {
    const deps = mockGitHub({}).deps;
    expect(
      resolveGitHubToken({
        ...deps,
        env: {},
        exec: async () => ({ stdout: "", exitCode: 1 }),
      }),
    ).rejects.toThrow("gh auth login");
  });
});

describe("scanGitHubRepository", () => {
  test("scans commit patches and Actions logs locally without sending values", async () => {
    const zip = await buildZip([
      {
        name: "build/1_Test.txt",
        content: `starting tests\nleaked ${DB_PASSWORD}\n`,
        deflate: true,
      },
    ]);
    const { deps, requests } = mockGitHub({
      "https://api.github.test/repos/acme/app/commits?per_page=30&page=1": () =>
        json([{ sha: "abc123" }]),
      "https://api.github.test/repos/acme/app/commits/abc123": () =>
        json({
          files: [
            { filename: "src/config.ts", status: "modified", patch: PATCH },
            { filename: "image.png", status: "modified" },
          ],
        }),
      "https://api.github.test/repos/acme/app/actions/runs?per_page=10&page=1": () =>
        json({ workflow_runs: [{ id: 42, name: "CI", status: "completed" }] }),
      "https://api.github.test/repos/acme/app/actions/runs/42/logs": () =>
        new Response(zip, { status: 200, headers: { "content-type": "application/zip" } }),
    });

    const result = await scanGitHubRepository({
      repo: parseRepoSlug("acme/app"),
      token: "test-token",
      commitLimit: 30,
      runLimit: 10,
      patterns: PATTERNS,
      deps,
    });

    expect(result.scanned).toEqual({
      commits: 1,
      runs: 1,
      logEntries: 1,
      skippedFiles: 1,
      skippedRuns: 0,
    });
    expect(result.findings).toEqual([
      {
        type: "commit",
        sha: "abc123",
        file: "src/config.ts",
        line: 2,
        secrets: [{ key: "STRIPE_KEY", environment: "production" }],
      },
      {
        type: "commit",
        sha: "abc123",
        file: "src/config.ts",
        line: 12,
        secrets: [{ key: "DB_PASSWORD", environment: "production" }],
      },
      {
        type: "log",
        runId: 42,
        runName: "CI",
        entry: "build/1_Test.txt",
        line: 2,
        secrets: [{ key: "DB_PASSWORD", environment: "production" }],
      },
    ]);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(STRIPE_KEY);
    expect(serialized).not.toContain(DB_PASSWORD);
    expect(JSON.stringify(requests)).not.toContain(STRIPE_KEY);
    expect(JSON.stringify(requests)).not.toContain(DB_PASSWORD);
    expect(requests.every((request) => request.headers.authorization === "Bearer test-token")).toBe(
      true,
    );
  });

  test("does not forward the GitHub token to a log download redirect", async () => {
    const zip = await buildZip([{ name: "job.txt", content: `token ${STRIPE_KEY}\n` }]);
    const { deps, requests } = mockGitHub({
      "https://api.github.test/repos/acme/app/commits?per_page=0&page=1": () => json([]),
      "https://api.github.test/repos/acme/app/actions/runs?per_page=10&page=1": () =>
        json({ workflow_runs: [{ id: 7, name: "CI", status: "completed" }] }),
      "https://api.github.test/repos/acme/app/actions/runs/7/logs": () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://pipelines.example.test/logs.zip" },
        }),
      "https://pipelines.example.test/logs.zip": () =>
        new Response(zip, { status: 200, headers: { "content-type": "application/zip" } }),
    });

    const result = await scanGitHubRepository({
      repo: parseRepoSlug("acme/app"),
      token: "secret-token",
      commitLimit: 0,
      runLimit: 10,
      patterns: PATTERNS,
      deps,
    });

    expect(result.findings).toEqual([
      {
        type: "log",
        runId: 7,
        runName: "CI",
        entry: "job.txt",
        line: 1,
        secrets: [{ key: "STRIPE_KEY", environment: "production" }],
      },
    ]);
    const download = requests.find((request) => request.url.includes("pipelines.example.test"));
    expect(download).toBeDefined();
    expect(download!.headers.authorization).toBeUndefined();
    const apiRequest = requests.find((request) => request.url.endsWith("/actions/runs/7/logs"));
    expect(apiRequest?.headers.authorization).toBe("Bearer secret-token");
  });

  test("skips expired logs and in-progress runs with warnings", async () => {
    const { deps } = mockGitHub({
      "https://api.github.test/repos/acme/app/commits?per_page=0&page=1": () => json([]),
      "https://api.github.test/repos/acme/app/actions/runs?per_page=10&page=1": () =>
        json({
          workflow_runs: [
            { id: 1, name: "Expired", status: "completed" },
            { id: 2, name: "Running", status: "in_progress" },
          ],
        }),
      "https://api.github.test/repos/acme/app/actions/runs/1/logs": () =>
        new Response("gone", { status: 410 }),
    });

    const result = await scanGitHubRepository({
      repo: parseRepoSlug("acme/app"),
      token: "test-token",
      commitLimit: 0,
      runLimit: 10,
      patterns: PATTERNS,
      deps,
    });

    expect(result.scanned).toEqual({
      commits: 0,
      runs: 0,
      logEntries: 0,
      skippedFiles: 0,
      skippedRuns: 2,
    });
    expect(result.findings).toEqual([]);
    expect(result.warnings).toContain("logs unavailable or expired for run 1");
  });

  test("surfaces authentication failures", async () => {
    const { deps } = mockGitHub({
      "https://api.github.test/repos/acme/app/commits?per_page=30&page=1": () =>
        json({ message: "Bad credentials" }, 401),
    });

    const error = await scanGitHubRepository({
      repo: parseRepoSlug("acme/app"),
      token: "bad",
      commitLimit: 30,
      runLimit: 10,
      patterns: PATTERNS,
      deps,
    }).catch((err) => err);

    expect(error).toBeInstanceOf(GitHubScanError);
    expect(error.status).toBe(401);
    expect(error.message).toContain("GITHUB_TOKEN");
  });
});

describe("fetchGitHubCommitPatches", () => {
  test("fetches commit details and skips missing patches", async () => {
    const { deps, requests } = mockGitHub({
      "https://api.github.test/repos/acme/app/commits?per_page=2&page=1": () =>
        json([{ sha: "one" }, { sha: "two" }]),
      "https://api.github.test/repos/acme/app/commits/one": () =>
        json({ files: [{ filename: "a.ts", status: "modified", patch: PATCH }] }),
      "https://api.github.test/repos/acme/app/commits/two": () =>
        json({ files: [{ filename: "b.ts", status: "modified" }] }),
    });

    const result = await fetchGitHubCommitPatches(parseRepoSlug("acme/app"), {
      token: "test-token",
      limit: 2,
      deps,
    });

    expect(result.scannedCommits).toBe(2);
    expect(result.files).toHaveLength(1);
    expect(result.skippedFiles).toBe(1);
    expect(requests).toHaveLength(3);
  });

  test("makes no requests when the commit limit is zero", async () => {
    const { deps, requests } = mockGitHub({});
    const result = await fetchGitHubCommitPatches(parseRepoSlug("acme/app"), {
      token: "test-token",
      limit: 0,
      deps,
    });

    expect(result).toEqual({ scannedCommits: 0, files: [], skippedFiles: 0, warnings: [] });
    expect(requests).toEqual([]);
  });
});
