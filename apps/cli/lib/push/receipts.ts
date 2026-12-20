import { constants as sqlite, Database } from "bun:sqlite";
import { closeSync, constants as fs, lstatSync, openSync, type Stats } from "node:fs";
import { isAbsolute, join, parse, resolve, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { z } from "zod";
import {
  isEnvironmentName,
  isProfileName,
  parseBindingPath,
  type ResolvedProfile,
} from "../profiles";
import type { PushTargetId } from "./types";

/** Fixed name inside the user config dir; never inside a project. */
export const RECEIPTS_FILE = "deployment-receipts.db";

export const RECEIPT_LIMITS = {
  perProject: 200,
  total: 2000,
  entriesPerReceipt: 1000,
  maxAgeDays: 180,
  readRows: 500,
} as const;

export const RECEIPTS_NOTE =
  "Local history of pushes recorded on this machine with --record-receipt. It is not an assertion of current remote state.";

const SCHEMA_VERSION = 1;
const DAY_MS = 86_400_000;
const HIDDEN = "[redacted]";
const SLUG = /^[a-z0-9][a-z0-9_.-]*$/i;
const DESTINATIONS: Record<PushTargetId, RegExp> = {
  cloudflare: SLUG,
  fly: SLUG,
  github: /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*(?: \(environment: [a-z0-9_-][\w. -]*\))?$/i,
  vercel:
    /^[a-z0-9][\w.-]*(?: \((?:production|preview|development)(?:, (?:production|preview|development))*\))?$/i,
};
const CREDENTIAL =
  /(?:^|[ /:.-])(?:[Bb]earer |gh[pousr]_|github_pat_|(?:sk|rk)_(?:live|test)_|relic_(?:api|st|sk|sa)_)/;

/** A URL or path can carry credentials in any component. Keep only known adapter labels. */
export function sanitizeDestination(raw: string, target: PushTargetId): string {
  const label = stripVTControlCharacters(raw);
  return label.length <= 200 && DESTINATIONS[target].test(label) && !CREDENTIAL.test(label)
    ? label
    : HIDDEN;
}

const name = z.string().refine((text) => !CREDENTIAL.test(text));
const id = name.regex(/^[A-Za-z0-9_-]{1,128}$/).refine((s) => s !== "null" && s !== "undefined");
const scopeSchema = z.strictObject({ userId: id, projectId: id });
const key = name.regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/);
const folder = name.refine((text) => !!parseBindingPath(`${text}/X`));
const entrySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("upsert"), output: key, key, folder: folder.nullable() }),
  z.strictObject({ status: z.literal("remove"), output: key, key: z.null(), folder: z.null() }),
]);
const receiptSchema = z
  .strictObject({
    target: z.enum(["vercel", "cloudflare", "github", "fly"]),
    destination: z.string(),
    environment: name.regex(/^[\w-][\w. -]*$/).refine(isEnvironmentName),
    recordedAt: z.int().positive().max(8_640_000_000_000_000),
    profile: name.refine(isProfileName).nullable(),
    entries: z.array(entrySchema).min(1).max(RECEIPT_LIMITS.entriesPerReceipt),
  })
  .refine((r) => sanitizeDestination(r.destination, r.target) === r.destination);

export type ReceiptScope = z.infer<typeof scopeSchema>;
export type ReceiptDraft = z.infer<typeof receiptSchema>;
type ReceiptEntry = z.infer<typeof entrySchema>;

export interface RecordedDelivery {
  recordedAt: string;
  environment: string;
  target: PushTargetId;
  destination: string;
  profile: string | null;
  output: string;
  source: string | null;
  status: ReceiptEntry["status"];
  matches: Array<"output" | "source">;
}

export class ReceiptError extends Error {
  override name = "ReceiptError";
}

export function assertReceiptScope(scope: ReceiptScope): void {
  if (!scopeSchema.safeParse(scope).success) {
    throw new ReceiptError("The user or project ID cannot be used for a receipt.");
  }
}

/** Rejects anything that is not exactly a receipt of names. Never echoes the offending value. */
export function validateReceipt(input: unknown): ReceiptDraft {
  const result = receiptSchema.safeParse(input);
  if (!result.success) throw new ReceiptError("Invalid deployment receipt metadata.");
  return result.data;
}

/** Accepts only the names passed to successful adapter calls, never a plan or a value map. */
export function buildReceiptDraft(input: {
  written: string[];
  removed: string[];
  environment: string;
  target: PushTargetId;
  destination: string;
  profile?: ResolvedProfile;
  folder?: string;
}): ReceiptDraft {
  const bindings = new Map(input.profile?.bindings.map((binding) => [binding.as, binding]));
  const entries = input.written.map((output): ReceiptEntry => {
    if (input.profile) {
      const binding = bindings.get(output);
      if (!binding) throw new ReceiptError("A pushed name is not part of the profile.");
      return { output, key: binding.key, folder: binding.folder ?? null, status: "upsert" };
    }
    return { output, key: output, folder: input.folder ?? null, status: "upsert" };
  });
  // Prune only knows the remote name. Do not infer a Relic source from today's profile.
  for (const output of input.removed) {
    entries.push({ output, key: null, folder: null, status: "remove" });
  }
  return validateReceipt({
    environment: input.environment,
    target: input.target,
    destination: sanitizeDestination(input.destination, input.target),
    recordedAt: Date.now(),
    profile: input.profile?.name ?? null,
    entries,
  });
}

function checkPrivate(stats: Stats, directory = false): void {
  const plain = directory ? stats.isDirectory() : stats.isFile() && stats.nlink === 1;
  if (!plain || stats.uid !== process.getuid!() || (stats.mode & 0o077) !== 0) {
    throw new ReceiptError("The receipt store must be private and owned by this user.");
  }
}

/** Login already created the config directory. Never follow links or change existing permissions. */
function checkDirectory(dir: string): boolean {
  if (
    process.platform === "win32" ||
    !process.getuid ||
    !fs.O_NOFOLLOW ||
    !sqlite.SQLITE_OPEN_NOFOLLOW
  ) {
    throw new ReceiptError("Deployment receipts require private POSIX file permissions.");
  }
  let path = parse(dir).root;
  if (!isAbsolute(dir) || resolve(dir) !== dir || path === dir) {
    throw new ReceiptError("Invalid receipt directory.");
  }
  for (const part of dir.slice(path.length).split(sep)) {
    path = join(path, part);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (!stats) return false;
    if (!stats.isDirectory()) throw new ReceiptError("Unsafe receipt directory.");
    if (path === dir) checkPrivate(stats, true);
    if (
      lstatSync(join(path, ".git"), { throwIfNoEntry: false }) ||
      lstatSync(join(path, "relic.toml"), { throwIfNoEntry: false })
    ) {
      throw new ReceiptError("Cannot store receipts in a project.");
    }
  }
  return true;
}

function checkFiles(path: string): Stats | undefined {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file) checkPrivate(file);
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    const sidecar = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (sidecar) checkPrivate(sidecar);
  }
  return file;
}

function schemaVersion(db: Database): number {
  return (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
}

function migrate(db: Database): void {
  db.transaction(() => {
    const version = schemaVersion(db);
    if (version === SCHEMA_VERSION) return;
    if (version !== 0) throw new ReceiptError("The receipt store uses an unknown format.");
    db.run(`
      CREATE TABLE IF NOT EXISTS receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        target TEXT NOT NULL CHECK (target IN ('vercel', 'cloudflare', 'github', 'fly')),
        destination TEXT NOT NULL,
        profile TEXT,
        recorded_at INTEGER NOT NULL
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS receipt_entries (
        receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
        output TEXT NOT NULL,
        source_key TEXT,
        folder TEXT,
        status TEXT NOT NULL CHECK (status IN ('upsert', 'remove'))
      )
    `);
    db.run(
      "CREATE INDEX IF NOT EXISTS receipts_scope ON receipts (user_id, project_id, recorded_at)",
    );
    db.run("CREATE INDEX IF NOT EXISTS receipt_entries_receipt ON receipt_entries (receipt_id)");
    db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }).immediate();
}

function openStore(dir: string, mode: "read" | "write" | "clear"): Database | null {
  let db: Database | undefined;
  try {
    if (!checkDirectory(dir)) return null;
    const path = join(dir, RECEIPTS_FILE);
    let expected = checkFiles(path);
    if (!expected) {
      if (mode !== "write") return null;
      try {
        closeSync(openSync(path, fs.O_CREAT | fs.O_EXCL | fs.O_RDWR | fs.O_NOFOLLOW, 0o600));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      expected = checkFiles(path);
      if (!expected) return null;
    }
    const flags = mode === "read" ? sqlite.SQLITE_OPEN_READONLY : sqlite.SQLITE_OPEN_READWRITE;
    db = new Database(path, flags | sqlite.SQLITE_OPEN_NOFOLLOW);
    const actual = lstatSync(path);
    if (actual.dev !== expected.dev || actual.ino !== expected.ino) {
      throw new ReceiptError("The receipt store changed while opening.");
    }
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA temp_store = MEMORY");
    db.run("PRAGMA foreign_keys = ON");
    if (mode !== "read") db.run("PRAGMA secure_delete = ON");
    if (mode === "write") migrate(db);
    else if (schemaVersion(db) !== SCHEMA_VERSION) {
      if (expected.size === 0) {
        db.close();
        return null;
      }
      throw new ReceiptError("The receipt store uses an unknown format.");
    }
    return db;
  } catch (err) {
    db?.close();
    throw err instanceof ReceiptError ? err : new ReceiptError("The receipt store is unreadable.");
  }
}

export function writeReceipt(dir: string, scope: ReceiptScope, draft: ReceiptDraft): void {
  assertReceiptScope(scope);
  const receipt = validateReceipt(draft);
  const db = openStore(dir, "write");
  if (!db) throw new ReceiptError("No private Relic config directory.");
  try {
    db.transaction(() => {
      const id = db
        .query(
          `INSERT INTO receipts (user_id, project_id, environment, target, destination, profile, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          scope.userId,
          scope.projectId,
          receipt.environment,
          receipt.target,
          receipt.destination,
          receipt.profile,
          receipt.recordedAt,
        ).lastInsertRowid;
      const insert = db.query(
        "INSERT INTO receipt_entries (receipt_id, output, source_key, folder, status) VALUES (?, ?, ?, ?, ?)",
      );
      for (const entry of receipt.entries) {
        insert.run(id, entry.output, entry.key, entry.folder, entry.status);
      }
      db.query("DELETE FROM receipts WHERE recorded_at < ?").run(
        receipt.recordedAt - RECEIPT_LIMITS.maxAgeDays * DAY_MS,
      );
      db.query(
        `DELETE FROM receipts WHERE user_id = ?1 AND project_id = ?2 AND id NOT IN (
           SELECT id FROM receipts WHERE user_id = ?1 AND project_id = ?2
           ORDER BY recorded_at DESC, id DESC LIMIT ?3)`,
      ).run(scope.userId, scope.projectId, RECEIPT_LIMITS.perProject);
      db.query(
        "DELETE FROM receipts WHERE id NOT IN (SELECT id FROM receipts ORDER BY recorded_at DESC, id DESC LIMIT ?)",
      ).run(RECEIPT_LIMITS.total);
    }).immediate();
  } catch (err) {
    throw err instanceof ReceiptError
      ? err
      : new ReceiptError("Could not write the receipt store.");
  } finally {
    db.close();
  }
}

interface DeliveryRow {
  recorded_at: number;
  environment: string;
  target: string;
  destination: string;
  profile: string | null;
  output: string;
  source_key: string | null;
  folder: string | null;
  status: string;
}

/**
 * Reads this user's receipts for one project that match `KEY` (output or source) or an exact
 * `folder/KEY` source. A missing store means no history; nothing is created on read.
 */
export function readDeliveries(
  dir: string,
  scope: ReceiptScope,
  query: { key: string; folder?: string },
  now = Date.now(),
): RecordedDelivery[] {
  assertReceiptScope(scope);
  const db = openStore(dir, "read");
  if (!db) return [];
  try {
    const rows = db
      .query(
        `SELECT r.recorded_at, r.environment, r.target, r.destination, r.profile,
                e.output, e.source_key, e.folder, e.status
         FROM receipt_entries e JOIN receipts r ON r.id = e.receipt_id
         WHERE r.user_id = ?1 AND r.project_id = ?2 AND r.recorded_at >= ?3
           AND ((?5 IS NULL AND (e.output = ?4 OR e.source_key = ?4))
                OR (e.source_key = ?4 AND e.folder = ?5 COLLATE NOCASE))
         ORDER BY r.recorded_at DESC, r.id DESC, e.rowid ASC
         LIMIT ?6`,
      )
      .all(
        scope.userId,
        scope.projectId,
        now - RECEIPT_LIMITS.maxAgeDays * DAY_MS,
        query.key,
        query.folder ?? null,
        RECEIPT_LIMITS.readRows,
      ) as DeliveryRow[];

    const deliveries: RecordedDelivery[] = [];
    for (const row of rows) {
      const receipt = validateReceipt({
        environment: row.environment,
        target: row.target,
        destination: row.destination,
        recordedAt: row.recorded_at,
        profile: row.profile,
        entries: [
          { output: row.output, key: row.source_key, folder: row.folder, status: row.status },
        ],
      });
      const entry = receipt.entries[0]!;
      const matches: RecordedDelivery["matches"] = [];
      if (query.folder === undefined && entry.output === query.key) matches.push("output");
      if (entry.key === query.key) matches.push("source");
      deliveries.push({
        recordedAt: new Date(receipt.recordedAt).toISOString(),
        environment: receipt.environment,
        target: receipt.target,
        destination: receipt.destination,
        profile: receipt.profile,
        output: entry.output,
        source:
          entry.key === null ? null : entry.folder ? `${entry.folder}/${entry.key}` : entry.key,
        status: entry.status,
        matches,
      });
    }
    return deliveries;
  } catch (err) {
    throw err instanceof ReceiptError ? err : new ReceiptError("The receipt store is unreadable.");
  } finally {
    db.close();
  }
}

/** Logout can pass the verified current user's ID before clearing the session. */
export function clearUserReceipts(dir: string, userId: string): void {
  if (!id.safeParse(userId).success) throw new ReceiptError("Invalid receipt user ID.");
  const db = openStore(dir, "clear");
  if (!db) return;
  try {
    db.query("DELETE FROM receipts WHERE user_id = ?").run(userId);
  } catch {
    throw new ReceiptError("Could not clear deployment receipts.");
  } finally {
    db.close();
  }
}
