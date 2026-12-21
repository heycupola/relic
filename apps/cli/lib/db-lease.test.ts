import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDatabaseLease,
  DbLeaseError,
  type DbLeaseRuntime,
  isDatabaseLeaseId,
  parseLeaseTtl,
  runChildWithLease,
} from "./db-lease";
import type { VaultRecord } from "./vault-store";

const ID = "00000000-0000-4000-8000-000000000001";
const OTHER_ID = "00000000-0000-4000-8000-000000000002";
const ADMIN_PASSWORD = "synthetic-admin-password";
const NOW = Date.parse("2026-06-01T12:00:00Z");
const FIELDS = {
  host: "db.example.test",
  port: "6432",
  database: "app",
  username: "admin",
  password: ADMIN_PASSWORD,
};

function record(overrides: Partial<VaultRecord> = {}): VaultRecord {
  return {
    id: ID,
    kind: "database",
    name: "synthetic",
    fields: { ...FIELDS },
    revision: 1,
    updatedAt: 1,
    links: [],
    ...overrides,
  };
}

interface SpawnCall {
  argv: string[];
  options: Parameters<DbLeaseRuntime["spawn"]>[1];
  stdin: Uint8Array;
  sql: string;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function fixture(results: number[] = [], trustedPaths = ["/usr/bin/psql"]) {
  const configDir = await mkdtemp(join(tmpdir(), "relic-lease-"));
  cleanups.push(() => rm(configDir, { recursive: true, force: true }));
  const calls: SpawnCall[] = [];
  const runtime: DbLeaseRuntime = {
    trusted: (path) => trustedPaths.includes(path),
    configDir: () => configDir,
    now: () => NOW,
    spawn(argv, options) {
      const sql = Buffer.from(options.stdin).toString("utf8");
      calls.push({ argv, options, stdin: options.stdin, sql });
      const code = results.shift() ?? 0;
      return { exited: Promise.resolve(code), exitCode: code, kill() {} };
    },
  };
  return { runtime, calls, results, configDir, ledgerDir: join(configDir, "db-leases") };
}

async function writeLedger(
  ledgerDir: string,
  name: string,
  entry: Record<string, unknown>,
): Promise<void> {
  await mkdir(ledgerDir, { recursive: true });
  await writeFile(join(ledgerDir, name), JSON.stringify(entry));
}

describe("database lease options", () => {
  test("parses bounded durations", () => {
    expect(parseLeaseTtl("30s")).toBe(30_000);
    expect(parseLeaseTtl("15m")).toBe(900_000);
    expect(parseLeaseTtl("1h")).toBe(3_600_000);
    expect(parseLeaseTtl("1d")).toBe(86_400_000);
    for (const bad of ["", "0s", "1", "1w", "25h", "1.5h", "-1h", " 1h", "1H", "1000000d"]) {
      expect(() => parseLeaseTtl(bad)).toThrow(DbLeaseError);
    }
  });

  test("accepts only UUID v4 item references", () => {
    expect(isDatabaseLeaseId(ID)).toBe(true);
    for (const bad of ["", "latest", ID.replace("-4", "-1"), `${ID}\n`]) {
      expect(isDatabaseLeaseId(bad)).toBe(false);
    }
  });
});

describe("database lease provisioning", () => {
  test("creates a temporary role, injects a verified-TLS URL and records a private ledger", async () => {
    const f = await fixture();
    const lease = await createDatabaseLease(record(), ID, 3_600_000, f.runtime);

    expect(f.calls).toHaveLength(1);
    const call = f.calls[0]!;
    expect(call.argv).toEqual([
      "/usr/bin/psql",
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
    ]);
    expect(call.options.cwd).toBe("/");
    expect(call.options.stdout).toBe("ignore");
    expect(call.options.stderr).toBe("ignore");
    expect(call.options.env).toEqual({
      HOME: "/dev/null",
      PGHOST: "db.example.test",
      PGPORT: "6432",
      PGUSER: "admin",
      PGDATABASE: "app",
      PGPASSWORD: ADMIN_PASSWORD,
      PGPASSFILE: "/dev/null",
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: "system",
      PGSSLCERTMODE: "disable",
      PGGSSENCMODE: "disable",
      PGREQUIREAUTH: "scram-sha-256",
      PSQL_HISTORY: "/dev/null",
      PGCONNECT_TIMEOUT: "15",
    });
    expect(JSON.stringify(call.argv)).not.toContain(lease.role);
    expect(JSON.stringify(call.argv)).not.toContain(ADMIN_PASSWORD);
    expect(call.sql).not.toContain(ADMIN_PASSWORD);
    expect(call.sql).toContain("SET LOCAL password_encryption = 'scram-sha-256'");
    expect(call.sql).toContain(`CREATE ROLE %I LOGIN PASSWORD %L VALID UNTIL %L`);
    expect(call.sql).toContain(`now() + interval '3600 seconds'`);
    expect(call.sql).toContain(`GRANT %I TO %I`);
    expect(call.sql).toContain(`ALTER ROLE %I SET role = %L`);
    expect(call.sql).toContain(lease.role);
    expect(call.sql).toContain("'admin'");
    // The SQL buffer is cleared once psql exits.
    expect([...call.stdin].every((byte) => byte === 0)).toBe(true);

    const url = new URL(lease.url);
    expect(url.protocol).toBe("postgresql:");
    expect(decodeURIComponent(url.username)).toBe(lease.role);
    const password = decodeURIComponent(url.password);
    expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(password).not.toBe(ADMIN_PASSWORD);
    expect(url.hostname).toBe("db.example.test");
    expect(url.port).toBe("6432");
    expect(url.pathname).toBe("/app");
    expect(url.searchParams.get("sslmode")).toBe("verify-full");
    expect(url.searchParams.get("sslrootcert")).toBe("system");
    expect(lease.role).toMatch(/^relic_lease_[0-9a-f]{16}$/);
    expect(lease.expiresAt).toBe(NOW + 3_600_000);
    expect(lease.staleCleanupFailed).toBe(false);

    const ledgerFile = join(f.ledgerDir, `${lease.role}.json`);
    expect(await readdir(f.ledgerDir)).toEqual([`${lease.role}.json`]);
    expect(JSON.parse(await readFile(ledgerFile, "utf8"))).toEqual({
      itemId: ID,
      role: lease.role,
      expiresAt: lease.expiresAt,
      pid: process.pid,
    });
    expect((await stat(ledgerFile)).mode & 0o777).toBe(0o600);
    expect((await stat(f.ledgerDir)).mode & 0o777).toBe(0o700);
    expect(await readFile(ledgerFile, "utf8")).not.toContain(password);
    expect(await readFile(ledgerFile, "utf8")).not.toContain(ADMIN_PASSWORD);

    expect(await lease.drop()).toBe(true);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]!.sql).toContain(`DROP ROLE IF EXISTS "${lease.role}"`);
    expect(await readdir(f.ledgerDir)).toEqual([]);
    // Dropping again is a no-op.
    expect(await lease.drop()).toBe(true);
    expect(f.calls).toHaveLength(2);
  });

  test("accepts a PostgreSQL URL item and decodes its password for psql only", async () => {
    const f = await fixture();
    const lease = await createDatabaseLease(
      record({ fields: { url: "postgresql://reader:fake%40%3A%2F@DB.Example.test/app" } }),
      ID,
      60_000,
      f.runtime,
    );
    expect(f.calls[0]!.options.env.PGHOST).toBe("db.example.test");
    expect(f.calls[0]!.options.env.PGPORT).toBe("5432");
    expect(f.calls[0]!.options.env.PGUSER).toBe("reader");
    expect(f.calls[0]!.options.env.PGDATABASE).toBe("app");
    expect(f.calls[0]!.options.env.PGPASSWORD).toBe("fake@:/");
    expect(new URL(lease.url).hostname).toBe("db.example.test");
    expect(new URL(lease.url).pathname).toBe("/app");
  });

  test("cleans stale leases for the same item before creating a new one", async () => {
    const f = await fixture([0, 0]);
    const staleRole = "relic_lease_aaaaaaaaaaaaaaaa";
    const otherRole = "relic_lease_bbbbbbbbbbbbbbbb";
    await writeLedger(f.ledgerDir, `${staleRole}.json`, {
      itemId: ID,
      role: staleRole,
      expiresAt: 1,
    });
    await writeLedger(f.ledgerDir, `${otherRole}.json`, {
      itemId: OTHER_ID,
      role: otherRole,
      expiresAt: 1,
    });
    await writeLedger(f.ledgerDir, "notes.json", { anything: true });

    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]!.sql).toContain(`DROP ROLE IF EXISTS "${staleRole}"`);
    expect(f.calls[1]!.sql).toContain(`CREATE ROLE %I LOGIN PASSWORD`);
    expect(lease.staleCleanupFailed).toBe(false);
    const files = await readdir(f.ledgerDir);
    expect(files).not.toContain(`${staleRole}.json`);
    expect(files).toContain(`${otherRole}.json`);
    expect(files).toContain("notes.json");
    expect(files).toContain(`${lease.role}.json`);
  });

  test("leaves another live process's lease alone", async () => {
    const f = await fixture([0]);
    const liveRole = "relic_lease_cccccccccccccccc";
    await writeLedger(f.ledgerDir, `${liveRole}.json`, {
      itemId: ID,
      role: liveRole,
      expiresAt: NOW + 60_000,
      pid: process.ppid,
    });

    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.sql).toContain("CREATE ROLE");
    expect(lease.staleCleanupFailed).toBe(false);
    const files = await readdir(f.ledgerDir);
    expect(files).toContain(`${liveRole}.json`);
    expect(files).toContain(`${lease.role}.json`);
  });

  test("reports stale cleanup failure without blocking a new lease", async () => {
    const f = await fixture([1, 1, 0]);
    const staleRole = "relic_lease_aaaaaaaaaaaaaaaa";
    await writeLedger(f.ledgerDir, `${staleRole}.json`, {
      itemId: ID,
      role: staleRole,
      expiresAt: 1,
    });

    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(f.calls).toHaveLength(3);
    expect(f.calls[0]!.sql).toContain(`DROP ROLE IF EXISTS "${staleRole}"`);
    expect(f.calls[1]!.sql).toContain(`REASSIGN OWNED BY "${staleRole}" TO "admin"`);
    expect(f.calls[2]!.sql).toContain("CREATE ROLE");
    expect(lease.staleCleanupFailed).toBe(true);
    expect(await readdir(f.ledgerDir)).toContain(`${staleRole}.json`);
  });

  test("keeps a ledger record after a failed provision so the next run cleans it", async () => {
    const f = await fixture([1]);
    let error: unknown;
    try {
      await createDatabaseLease(record(), ID, 60_000, f.runtime);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(DbLeaseError);
    expect((error as Error).message).toContain("Could not create the temporary PostgreSQL role");
    expect((error as Error).message).not.toContain(ADMIN_PASSWORD);
    expect((error as Error).message).not.toContain("synthetic");
    const files = await readdir(f.ledgerDir);
    expect(files).toHaveLength(1);
    const staleRole = files[0]!.replace(/\.json$/, "");

    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(f.calls).toHaveLength(3);
    expect(f.calls[1]!.sql).toContain(`DROP ROLE IF EXISTS "${staleRole}"`);
    expect(f.calls[2]!.sql).toContain("CREATE ROLE");
    expect(await readdir(f.ledgerDir)).toEqual([`${lease.role}.json`]);
  });

  test("uses reassign/drop-owned fallback when a role owns objects", async () => {
    const f = await fixture([0, 1, 0]);
    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(await lease.drop()).toBe(true);
    expect(f.calls).toHaveLength(3);
    expect(f.calls[1]!.sql).toContain(`DROP ROLE IF EXISTS "${lease.role}"`);
    expect(f.calls[2]!.sql).toContain(`REASSIGN OWNED BY "${lease.role}" TO "admin"`);
    expect(f.calls[2]!.sql).toContain(`DROP OWNED BY "${lease.role}"`);
    expect(f.calls[2]!.sql).toContain(`DROP ROLE "${lease.role}"`);
    expect(await readdir(f.ledgerDir)).toEqual([]);
  });

  test("keeps the ledger and reports failure when cleanup cannot drop the role", async () => {
    const f = await fixture([0, 1, 1]);
    const lease = await createDatabaseLease(record(), ID, 60_000, f.runtime);
    expect(await lease.drop()).toBe(false);
    expect(await readdir(f.ledgerDir)).toEqual([`${lease.role}.json`]);
    f.results.push(0);
    expect(await lease.drop()).toBe(true);
    expect(await readdir(f.ledgerDir)).toEqual([]);
  });

  test("refuses invalid items and missing trusted clients before any process or ledger", async () => {
    const invalid: Array<[Partial<VaultRecord>, string]> = [
      [{ id: OTHER_ID }, "verify"],
      [{ revision: 0 }, "verify"],
      [{ kind: "login", fields: { username: "user", password: "pass" } }, "PostgreSQL"],
      [{ fields: { ...FIELDS, expires_at: "2026-01-01T00:00:00Z" } }, "expired"],
      [{ fields: { ...FIELDS, host: "a b.test" } }, "DNS"],
      [
        {
          fields: {
            ...FIELDS,
            url: "postgresql://admin:pass@db.example.test/app",
          },
        },
        "Use PostgreSQL",
      ],
      [{ fields: { ...FIELDS, options: "-c" } }, "unsupported"],
    ];
    for (const [overrides, message] of invalid) {
      const f = await fixture();
      await expect(createDatabaseLease(record(overrides), ID, 60_000, f.runtime)).rejects.toThrow(
        message,
      );
      expect(f.calls).toHaveLength(0);
      await expect(readdir(f.ledgerDir)).rejects.toThrow();
    }

    const wrongId = await fixture();
    await expect(
      createDatabaseLease(record(), "not-a-uuid", 60_000, wrongId.runtime),
    ).rejects.toThrow("UUID");
    expect(wrongId.calls).toHaveLength(0);

    const badTtl = await fixture();
    await expect(createDatabaseLease(record(), ID, 999, badTtl.runtime)).rejects.toThrow("--ttl");
    expect(badTtl.calls).toHaveLength(0);

    const untrusted = await fixture([], []);
    await expect(createDatabaseLease(record(), ID, 60_000, untrusted.runtime)).rejects.toThrow(
      "trusted native psql",
    );
    expect(untrusted.calls).toHaveLength(0);
  });
});

describe("leased command execution", () => {
  test("passes the leased environment, waits for exit, then drops the role", async () => {
    let drops = 0;
    const result = await runChildWithLease(
      [
        process.execPath,
        "-e",
        'if (process.env.DATABASE_URL !== "postgresql://test") process.exit(4); process.exit(7);',
      ],
      { PATH: process.env.PATH ?? "", DATABASE_URL: "postgresql://test" },
      {
        drop: async () => {
          drops++;
          return true;
        },
      },
    );
    expect(result).toEqual({ exitCode: 7, dropped: true });
    expect(drops).toBe(1);
  });

  test("drops the role after a failed command and reports cleanup failure", async () => {
    let drops = 0;
    const failed = await runChildWithLease(
      [process.execPath, "-e", "process.exit(5)"],
      { PATH: process.env.PATH ?? "" },
      {
        drop: async () => {
          drops++;
          return true;
        },
      },
    );
    expect(failed).toEqual({ exitCode: 5, dropped: true });
    expect(drops).toBe(1);

    const notDropped = await runChildWithLease(
      [process.execPath, "-e", "process.exit(0)"],
      { PATH: process.env.PATH ?? "" },
      { drop: async () => false },
    );
    expect(notDropped).toEqual({ exitCode: 0, dropped: false });
  });

  test("returns 127 and still drops the role when the command cannot start", async () => {
    let drops = 0;
    const result = await runChildWithLease(
      ["/definitely/not-a-real-command-relic"],
      { PATH: process.env.PATH ?? "" },
      {
        drop: async () => {
          drops++;
          return true;
        },
      },
    );
    expect(result).toEqual({ exitCode: 127, dropped: true });
    expect(drops).toBe(1);
  });

  test.skipIf(process.platform === "win32")("preserves a signal exit status", async () => {
    let drops = 0;
    const result = await runChildWithLease(
      [process.execPath, "-e", "process.kill(process.pid, 'SIGTERM')"],
      { PATH: process.env.PATH ?? "" },
      {
        drop: async () => {
          drops++;
          return true;
        },
      },
    );
    expect(result).toEqual({ exitCode: 143, dropped: true });
    expect(drops).toBe(1);
  });
});
