import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearUserReceipts,
  readDeliveries,
  RECEIPT_LIMITS,
  RECEIPTS_FILE,
  ReceiptError,
  type ReceiptDraft,
  sanitizeDestination,
  validateReceipt,
  writeReceipt,
} from "./receipts";

const scope = { userId: "alice", projectId: "proj" };
const entry = { output: "DB_URL", key: "URL", folder: "database", status: "upsert" } as const;
const draft: ReceiptDraft = {
  environment: "staging",
  target: "github",
  destination: "demo/web (environment: staging)",
  profile: "web",
  recordedAt: Date.now(),
  entries: [entry],
};

test("accepts only known destination labels, with no paths, URL credentials or terminal codes", () => {
  expect(sanitizeDestination("\x1b[31mweb\x1b[0m (production, preview)", "vercel")).toBe(
    "web (production, preview)",
  );
  expect(sanitizeDestination("demo/web", "github")).toBe("demo/web");
  expect(sanitizeDestination("app-preview", "cloudflare")).toBe("app-preview");
  for (const raw of [
    "https://user:fake@host/path-token?x=secret",
    "../../private",
    "C:\\home\\secret",
    "app/synthetic_token",
    "app\nauth",
    "ghp_fixture",
    "name@example.com",
    "name#secret",
  ]) {
    expect(sanitizeDestination(raw, "fly")).toBe("[redacted]");
  }
});

test("rejects extra fields, invalid source metadata and out-of-bounds receipts without echoing input", () => {
  for (const partial of [
    { env: { TOKEN: "sensitive" } },
    { plan: {} },
    { target: "unknown" },
    { environment: "https://user:sensitive@host" },
    { environment: "sk_live_sensitive" },
    { profile: "ghp_sensitive" },
    { destination: "demo/web?token=sensitive" },
    { entries: [] },
    { entries: Array(RECEIPT_LIMITS.entriesPerReceipt + 1).fill(entry) },
    ...[
      { hash: "sensitive" },
      { size: 3 },
      { value: "sensitive" },
      { status: "remove" },
      { key: null },
      { key: "github_pat_sensitive" },
      { output: "NAME=sensitive" },
      { folder: "../path" },
    ].map((extra) => ({ entries: [{ ...entry, ...extra }] })),
  ]) {
    expect(() => validateReceipt({ ...draft, ...partial })).toThrow(
      "Invalid deployment receipt metadata.",
    );
  }
});

describe.skipIf(process.platform === "win32")("private local receipt history", () => {
  let root: string;
  let dir: string;
  let file: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "relic-receipts-")));
    dir = join(root, "config");
    mkdirSync(dir, { mode: 0o700 });
    file = join(dir, RECEIPTS_FILE);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("does not create storage on read; isolates projects and logins, including cleanup", () => {
    const query = { key: "DB_URL" };
    const otherUser = { ...scope, userId: "bob" };
    const otherProject = { ...scope, projectId: "other" };
    expect(readDeliveries(dir, scope, query)).toEqual([]);
    clearUserReceipts(dir, scope.userId);
    expect(existsSync(file)).toBe(false);
    writeReceipt(dir, scope, draft);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readDeliveries(dir, otherUser, query)).toEqual([]);
    expect(readDeliveries(dir, otherProject, query)).toEqual([]);
    expect(readDeliveries(dir, scope, query)[0]?.matches).toEqual(["output"]);
    expect(readDeliveries(dir, scope, { key: "URL", folder: "Database" })[0]).toMatchObject({
      source: "database/URL",
      output: "DB_URL",
      matches: ["source"],
      profile: "web",
    });
    expect(readDeliveries(dir, scope, { key: "URL", folder: "other" })).toEqual([]);
    writeReceipt(dir, otherUser, draft);
    writeReceipt(dir, otherProject, draft);
    clearUserReceipts(dir, scope.userId);
    expect(readDeliveries(dir, scope, query)).toEqual([]);
    expect(readDeliveries(dir, otherProject, query)).toEqual([]);
    expect(readDeliveries(dir, otherUser, query)).toHaveLength(1);
  });

  test("checks ownership boundaries before use, including parent links and SQLite sidecars", () => {
    const linked = join(root, "linked");
    symlinkSync(dir, linked);
    expect(() => writeReceipt(linked, scope, draft)).toThrow(ReceiptError);
    expect(() => readDeliveries(join(linked, "subdir"), scope, { key: "URL" })).toThrow(
      ReceiptError,
    );
    expect(() => writeReceipt(dir, { ...scope, userId: "../name" }, draft)).toThrow(ReceiptError);
    expect(existsSync(file)).toBe(false);
    const target = join(root, "untouched");
    writeFileSync(target, "fixture", { mode: 0o600 });
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      symlinkSync(target, file + suffix);
      expect(() => writeReceipt(dir, scope, draft)).toThrow(ReceiptError);
      expect(() => readDeliveries(dir, scope, { key: "URL" })).toThrow(ReceiptError);
      rmSync(file + suffix);
    }
    linkSync(target, file);
    expect(() => writeReceipt(dir, scope, draft)).toThrow(ReceiptError);
    expect(statSync(target).size).toBe("fixture".length);
    rmSync(file);
    chmodSync(dir, 0o755);
    expect(() => writeReceipt(dir, scope, draft)).toThrow(ReceiptError);
    chmodSync(dir, 0o700);
    mkdirSync(join(root, ".git"));
    expect(() => writeReceipt(dir, scope, draft)).toThrow(ReceiptError);
    expect(existsSync(file)).toBe(false);
  });

  test("refuses public files and unsafe metadata on read", () => {
    writeReceipt(dir, scope, draft);
    chmodSync(file, 0o644);
    expect(() => readDeliveries(dir, scope, { key: "URL" })).toThrow(ReceiptError);
    chmodSync(file, 0o600);
    const db = new Database(file);
    db.run("UPDATE receipts SET destination = 'https://private/path'");
    db.close();
    expect(() => readDeliveries(dir, scope, { key: "URL" })).toThrow(ReceiptError);
  });

  test("keeps the newest pushes, hides expired entries and filters folder matches before limiting", () => {
    for (let i = 0; i <= RECEIPT_LIMITS.perProject; i++) {
      writeReceipt(dir, scope, { ...draft, recordedAt: draft.recordedAt + i });
    }
    const rows = readDeliveries(dir, scope, { key: "URL" });
    expect(rows).toHaveLength(RECEIPT_LIMITS.perProject);
    expect(rows.at(-1)?.recordedAt).toBe(new Date(draft.recordedAt + 1).toISOString());
    const future = draft.recordedAt + (RECEIPT_LIMITS.maxAgeDays + 1) * 86_400_000;
    expect(readDeliveries(dir, scope, { key: "URL" }, future)).toEqual([]);
    writeReceipt(dir, scope, {
      ...draft,
      recordedAt: future,
      entries: Array.from({ length: RECEIPT_LIMITS.readRows }, (_, i) => ({
        ...entry,
        output: `URL_${i}`,
        folder: "other",
      })).concat([entry]),
    });
    expect(readDeliveries(dir, scope, { key: "URL" }, future)).toHaveLength(
      RECEIPT_LIMITS.readRows,
    );
    expect(readDeliveries(dir, scope, { key: "URL", folder: "database" }, future)).toHaveLength(1);
  }, 15_000);

  test("parallel CLI processes do not lose pushes on first use", async () => {
    const script = `
      import { writeReceipt } from ${JSON.stringify(join(import.meta.dir, "receipts.ts"))};
      writeReceipt(process.env.HOME, ${JSON.stringify(scope)}, ${JSON.stringify(draft)});
    `;
    const jobs = Array.from({ length: 4 }, () =>
      Bun.spawn([process.execPath, "--no-install", "--no-env-file", "-e", script], {
        cwd: root,
        env: { HOME: dir, RELIC_TELEMETRY: "false" },
        stderr: "pipe",
      }),
    );
    expect(await Promise.all(jobs.map((job) => job.exited))).toEqual([0, 0, 0, 0]);
    expect(readDeliveries(dir, scope, { key: "URL" })).toHaveLength(jobs.length);
  });
});
