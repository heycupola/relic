import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getConfigDir } from "@repo/logger";
import { type Connection, connectionFor, connectionForUrl } from "./connect";
import { PSQL, psqlEnvironment, trusted } from "./connect-native";
import { assessVaultItem } from "./vault-health";
import type { VaultRecord } from "./vault-store";

type DatabaseConnection = Extract<Connection, { kind: "database" }>;
type Child = Pick<Bun.Subprocess, "exitCode" | "exited" | "kill">;

export interface DbLeaseRuntime {
  trusted(path: string): boolean;
  spawn(
    argv: string[],
    options: {
      cwd: "/";
      env: Record<string, string>;
      stdin: Uint8Array;
      stdout: "ignore";
      stderr: "ignore";
      timeout?: number;
      killSignal?: "SIGKILL";
    },
  ): Child;
  configDir(): string;
  now(): number;
}

export interface DatabaseLease {
  readonly role: string;
  readonly expiresAt: number;
  /** Connection URL for the temporary role. From a vault item it requires verified TLS. */
  readonly url: string;
  readonly password: string;
  /** A previous lease for this item could not be dropped and will be retried. */
  readonly staleCleanupFailed: boolean;
  /** Drops the role and removes its local ledger entry. Idempotent. */
  drop(): Promise<boolean>;
}

/** Only fixed, local diagnostics may reach the terminal. */
export class DbLeaseError extends Error {}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ROLE_NAME = /^relic_lease_[0-9a-f]{16}$/;
const ROLE_PREFIX = "relic_lease_";
const LEDGER_DIR = "db-leases";
const TTL_UNITS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};
export const MAX_LEASE_TTL_MS = 24 * 60 * 60 * 1_000;
const COMMAND_NOT_FOUND_EXIT_CODE = 127;

export function isDatabaseLeaseId(value: string): boolean {
  return UUID_V4.test(value);
}

/** Milliseconds of a duration such as 15m, or null when it is not one between 1s and 24h. */
export function leaseDuration(value: string): number | null {
  const match = /^([1-9]\d{0,5})([smhd])$/.exec(value);
  const ms = match ? Number(match[1]) * TTL_UNITS[match[2]!]! : Number.NaN;
  return Number.isSafeInteger(ms) && ms >= 1_000 && ms <= MAX_LEASE_TTL_MS ? ms : null;
}

export function parseLeaseTtl(value: string): number {
  const ms = leaseDuration(value);
  if (ms === null) {
    throw new DbLeaseError("--ttl must be a duration like 30s, 15m, 1h or 1d, between 1s and 24h.");
  }
  return ms;
}

function quoteIdent(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function ledgerDirectory(runtime: DbLeaseRuntime): string {
  return join(runtime.configDir(), LEDGER_DIR);
}

function adminConnection(item: VaultRecord, expectedId: string, now: number): DatabaseConnection {
  if (!isDatabaseLeaseId(expectedId)) {
    throw new DbLeaseError("Use one personal vault database item UUID with --db-lease.");
  }
  if (item.id !== expectedId || !Number.isSafeInteger(item.revision) || item.revision < 1) {
    throw new DbLeaseError("Could not verify the selected vault item.");
  }
  if (item.kind !== "database") {
    throw new DbLeaseError("Select a personal PostgreSQL database item.");
  }
  if (assessVaultItem(item, now, 0).status === "overdue") {
    throw new DbLeaseError("This vault item has expired. Update it before leasing credentials.");
  }
  let target: Connection;
  try {
    target = connectionFor(item);
  } catch (err) {
    // Connection validation errors are fixed diagnostics, never submitted values.
    throw new DbLeaseError(err instanceof Error ? err.message : "Invalid database item.");
  }
  if (target.kind !== "database") {
    throw new DbLeaseError("Select a personal PostgreSQL database item.");
  }
  return target;
}

/**
 * The new role acts as `parent`: the admin role itself or, where PostgreSQL 16 and later don't let
 * a role grant itself, the one group role (NOLOGIN) that the admin role may grant. More than one
 * is refused, because a guess could give the command the wrong rights.
 */
function provisionSql(admin: string, role: string, password: string, ttlSeconds: number): string {
  return [
    "\\set ON_ERROR_STOP on",
    "\\set VERBOSITY terse",
    "BEGIN;",
    "SET LOCAL password_encryption = 'scram-sha-256';",
    "DO $relic$",
    "DECLARE",
    `  parent name := ${quoteLiteral(admin)};`,
    "BEGIN",
    `  IF current_setting('server_version_num')::int >= 160000 AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = ${quoteLiteral(admin)}) THEN`,
    "    SELECT DISTINCT r.rolname INTO STRICT parent FROM pg_auth_members m",
    "      JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles a ON a.oid = m.member",
    `      WHERE a.rolname = ${quoteLiteral(admin)} AND m.admin_option AND NOT r.rolcanlogin AND r.rolname !~ '^pg_';`,
    "  END IF;",
    `  EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L VALID UNTIL %L', ${quoteLiteral(role)}, ${quoteLiteral(password)}, now() + interval '${ttlSeconds} seconds');`,
    `  EXECUTE format('GRANT %I TO %I', parent, ${quoteLiteral(role)});`,
    `  EXECUTE format('ALTER ROLE %I SET role = %L', ${quoteLiteral(role)}, parent);`,
    "END",
    "$relic$;",
    "COMMIT;",
    "",
  ].join("\n");
}

function dropSql(role: string): string {
  return [
    "\\set ON_ERROR_STOP on",
    "\\set VERBOSITY terse",
    `DROP ROLE IF EXISTS ${quoteIdent(role)};`,
    "",
  ].join("\n");
}

function forceDropSql(admin: string, role: string): string {
  return [
    "\\set ON_ERROR_STOP on",
    "\\set VERBOSITY terse",
    "BEGIN;",
    `REASSIGN OWNED BY ${quoteIdent(role)} TO ${quoteIdent(admin)};`,
    `DROP OWNED BY ${quoteIdent(role)};`,
    `DROP ROLE ${quoteIdent(role)};`,
    "COMMIT;",
    "",
  ].join("\n");
}

function findPsql(runtime: DbLeaseRuntime): string {
  const psql = PSQL.find((path) => runtime.trusted(path));
  if (!psql) throw new DbLeaseError("No trusted native psql client was found.");
  return psql;
}

async function runPsql(
  psql: string,
  target: DatabaseConnection,
  sql: string,
  runtime: DbLeaseRuntime,
): Promise<boolean> {
  const bytes = Buffer.from(sql, "utf8");
  try {
    const child = runtime.spawn(
      [
        psql,
        "-X",
        "-w",
        "-n",
        "-q",
        "-t",
        "-A",
        "-P",
        "pager=off",
        "-v",
        "ON_ERROR_STOP=1",
        "-f",
        "-",
      ],
      {
        cwd: "/",
        env: { ...psqlEnvironment(target), PGCONNECT_TIMEOUT: "15" },
        stdin: bytes,
        stdout: "ignore",
        stderr: "ignore",
        timeout: 30_000,
        killSignal: "SIGKILL",
      },
    );
    return (await child.exited) === 0;
  } catch {
    return false;
  } finally {
    bytes.fill(0);
  }
}

async function dropRole(
  psql: string,
  target: DatabaseConnection,
  role: string,
  runtime: DbLeaseRuntime,
): Promise<boolean> {
  if (await runPsql(psql, target, dropSql(role), runtime)) return true;
  // Objects created while the session used the admin role belong to that role.
  // If the command changed roles and left owned objects, keep them under the admin.
  return runPsql(psql, target, forceDropSql(target.username, role), runtime);
}

interface LedgerEntry {
  itemId: string;
  role: string;
  expiresAt: number;
  pid?: number;
}

function parseLedgerEntry(raw: string): LedgerEntry | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    const { itemId, role, expiresAt, pid } = record;
    if (
      typeof itemId !== "string" ||
      typeof role !== "string" ||
      !ROLE_NAME.test(role) ||
      typeof expiresAt !== "number" ||
      !Number.isFinite(expiresAt) ||
      (pid !== undefined && (typeof pid !== "number" || !Number.isSafeInteger(pid)))
    ) {
      return;
    }
    return { itemId, role, expiresAt, ...(pid !== undefined && { pid }) };
  } catch {
    return;
  }
}

function processAlive(pid: number | undefined): boolean {
  if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Roles in use by a run of this process. An MCP server can have more than one at a time. */
const inUse = new Set<string>();

async function cleanupStaleLeases(
  psql: string,
  target: DatabaseConnection,
  itemId: string,
  runtime: DbLeaseRuntime,
): Promise<{ dropped: number; failed: number }> {
  const directory = ledgerDirectory(runtime);
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return { dropped: 0, failed: 0 };
  }
  let dropped = 0;
  let failed = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const path = join(directory, name);
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      continue;
    }
    const entry = parseLedgerEntry(raw);
    if (!entry || entry.itemId !== itemId || name !== `${entry.role}.json`) continue;
    if (inUse.has(entry.role)) continue;
    // Another live process may own this lease. Expired roles cannot log in anyway.
    if (entry.pid !== process.pid && processAlive(entry.pid) && entry.expiresAt > runtime.now()) {
      continue;
    }
    if (await dropRole(psql, target, entry.role, runtime)) {
      await unlink(path).catch(() => {});
      dropped++;
    } else {
      failed++;
    }
  }
  return { dropped, failed };
}

function leaseUrl(target: DatabaseConnection, role: string, password: string): string {
  const auth = `${encodeURIComponent(role)}:${encodeURIComponent(password)}`;
  return `postgresql://${auth}@${target.host}:${target.port}/${encodeURIComponent(target.database)}?sslmode=verify-full&sslrootcert=system`;
}

export async function createDatabaseLease(
  item: VaultRecord,
  expectedId: string,
  ttlMs: number,
  runtime: DbLeaseRuntime = systemRuntime,
): Promise<DatabaseLease> {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 || ttlMs > MAX_LEASE_TTL_MS) {
    throw new DbLeaseError("--ttl must be between 1s and 24h.");
  }
  const now = runtime.now();
  return leaseFrom(adminConnection(item, expectedId, now), item.id, ttlMs, now, runtime);
}

/** Leases from a PostgreSQL URL in a project environment instead of a personal vault item. */
export async function createDatabaseLeaseFromUrl(
  url: string,
  ttlMs: number,
  runtime: DbLeaseRuntime = systemRuntime,
): Promise<DatabaseLease> {
  let target: DatabaseConnection;
  try {
    target = connectionForUrl(url);
  } catch (err) {
    // Connection validation errors are fixed diagnostics, never submitted values.
    throw new DbLeaseError(err instanceof Error ? err.message : "Invalid PostgreSQL URL.");
  }
  // The ledger has to find the same database again, but it must not say which one it is.
  const { host, port, database, username } = target;
  const id = createHash("sha256").update([host, port, database, username].join("\n")).digest("hex");
  const lease = await leaseFrom(target, `url:${id}`, ttlMs, runtime.now(), runtime);
  // The command keeps the host and the options it already works with.
  const rest = url.trim().slice(url.trim().indexOf("@"));
  return { ...lease, url: `postgresql://${lease.role}:${lease.password}${rest}` };
}

async function leaseFrom(
  target: DatabaseConnection,
  itemId: string,
  ttlMs: number,
  now: number,
  runtime: DbLeaseRuntime,
): Promise<DatabaseLease> {
  const psql = findPsql(runtime);
  const stale = await cleanupStaleLeases(psql, target, itemId, runtime);

  const role = `${ROLE_PREFIX}${randomBytes(8).toString("hex")}`;
  const password = randomBytes(24).toString("base64url");
  const expiresAt = now + ttlMs;
  const directory = ledgerDirectory(runtime);
  const ledgerPath = join(directory, `${role}.json`);
  inUse.add(role);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(ledgerPath, JSON.stringify({ itemId, role, expiresAt, pid: process.pid }), {
      mode: 0o600,
      flag: "wx",
    });
  } catch {
    inUse.delete(role);
    throw new DbLeaseError("Could not record the temporary database lease on this device.");
  }

  const created = await runPsql(
    psql,
    target,
    provisionSql(target.username, role, password, Math.floor(ttlMs / 1_000)),
    runtime,
  );
  if (!created) {
    // Keep the ledger record: if the connection failed around COMMIT, the next run
    // will drop the role. A failed transaction leaves no role and the drop is a no-op.
    inUse.delete(role);
    throw new DbLeaseError(
      "Could not create the temporary PostgreSQL role. Check the rights of the role in the URL (https://docs.withrelic.com/guides/coding-agents#database-leases) and the server's TLS.",
    );
  }

  const url = leaseUrl(target, role, password);
  let finished = false;
  return {
    role,
    expiresAt,
    url,
    password,
    staleCleanupFailed: stale.failed > 0,
    async drop() {
      if (finished) return true;
      // From here on the next run may retry the drop.
      inUse.delete(role);
      if (!(await dropRole(psql, target, role, runtime))) return false;
      finished = true;
      await unlink(ledgerPath).catch(() => {});
      return true;
    },
  };
}

export interface LeasedChildResult {
  exitCode: number;
  dropped: boolean;
}

/**
 * Runs a command with the leased URL and waits for it, so the role can be dropped after exit.
 * The runner execs on Unix and cannot clean up afterwards, so this path spawns and waits.
 */
export async function runChildWithLease(
  command: string[],
  childEnv: Record<string, string>,
  lease: Pick<DatabaseLease, "drop">,
): Promise<LeasedChildResult> {
  const signals: readonly NodeJS.Signals[] =
    process.platform === "win32"
      ? ["SIGINT", "SIGTERM"]
      : ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"];
  let child: ReturnType<typeof Bun.spawn> | undefined;
  let forceStop: ReturnType<typeof setTimeout> | undefined;
  const forward = (signal: NodeJS.Signals) => {
    if (!child || child.exitCode !== null) return;
    try {
      child.kill(signal);
    } catch {
      // The command may have exited between the status check and the signal.
    }
    forceStop ??= setTimeout(() => {
      if (!child || child.exitCode !== null) return;
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    }, 5_000);
  };
  const handlers = signals.map((signal) => [signal, () => forward(signal)] as const);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let exitCode: number;
  try {
    child = Bun.spawn(command, {
      env: childEnv,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    exitCode = await child.exited;
  } catch {
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    }
    exitCode = COMMAND_NOT_FOUND_EXIT_CODE;
  } finally {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    clearTimeout(forceStop);
  }
  let dropped = true;
  try {
    dropped = await lease.drop();
  } catch {
    dropped = false;
  }
  return { exitCode, dropped };
}

const systemRuntime: DbLeaseRuntime = {
  trusted,
  spawn: (argv, options) => Bun.spawn(argv, options),
  configDir: getConfigDir,
  now: Date.now,
};
