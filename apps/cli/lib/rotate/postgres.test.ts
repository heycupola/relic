import { describe, expect, test } from "bun:test";
import { PostgresAdapter, postgresRotationAdapterFactory } from "./postgres";
import { createFakeRotateDeps, failExec } from "./test-helpers";
import { RotationError } from "./types";

const ADMIN_URL = "postgres://admin:adminpass@db.example.com:5432/postgres?sslmode=require";
const PSQL = "/usr/bin/psql";

describe("PostgreSQL rotation adapter", () => {
  test("generates a password, preserves the connection URL, and applies it with psql", async () => {
    const { deps, execCalls } = createFakeRotateDeps({
      env: { RELIC_POSTGRES_ADMIN_URL: ADMIN_URL },
      binaries: { psql: PSQL },
    });

    const adapter = await postgresRotationAdapterFactory.create(
      { provider: "postgres", environment: "production", key: "DATABASE_URL" },
      deps,
    );

    const oldValue = "postgres://app:oldpass@db.example.com:5432/appdb?sslmode=require";
    const created = await adapter.create(oldValue);

    expect(created.pendingUntilRevoke).toBe(true);
    expect(created.oldCredentialLabel).toContain('PostgreSQL role "app"');
    const next = new URL(created.value);
    expect(next.protocol).toBe("postgres:");
    expect(next.username).toBe("app");
    expect(next.hostname).toBe("db.example.com");
    expect(next.port).toBe("5432");
    expect(next.pathname).toBe("/appdb");
    expect(next.searchParams.get("sslmode")).toBe("require");
    expect(next.password).not.toBe("oldpass");
    expect(next.password).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(execCalls).toHaveLength(0);

    await adapter.revoke(oldValue, created);

    expect(execCalls).toHaveLength(1);
    const call = execCalls[0]!;
    expect(call.command).toBe(PSQL);
    expect(call.args).toEqual(["-X", "-q", "-v", "ON_ERROR_STOP=1", "-w"]);
    expect(call.options?.env).toMatchObject({
      PGHOST: "db.example.com",
      PGPORT: "5432",
      PGUSER: "admin",
      PGPASSWORD: "adminpass",
      PGDATABASE: "postgres",
      PGSSLMODE: "require",
    });
    expect(call.options?.input).toBe(`ALTER ROLE "app" WITH PASSWORD '${next.password}';\n`);
    expect(JSON.stringify(call.args)).not.toContain(next.password);
    expect(JSON.stringify(call.args)).not.toContain("adminpass");
    expect(call.options?.input).not.toContain("adminpass");
  });

  test("supports bare password secrets and quotes identifiers", async () => {
    const { deps, execCalls } = createFakeRotateDeps({
      env: { RELIC_POSTGRES_ADMIN_URL: ADMIN_URL },
      binaries: { psql: PSQL },
    });

    const adapter = await postgresRotationAdapterFactory.create(
      {
        provider: "postgres",
        environment: "production",
        key: "POSTGRES_PASSWORD",
        postgresRole: 'app"role',
      },
      deps,
    );

    const created = await adapter.create("old-password");
    expect(created.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await adapter.revoke("old-password", created);
    expect(execCalls[0]!.options?.input).toBe(
      `ALTER ROLE "app""role" WITH PASSWORD '${created.value}';\n`,
    );
  });

  test("requires a role when the secret is not a connection URL", async () => {
    const { deps } = createFakeRotateDeps({
      env: { RELIC_POSTGRES_ADMIN_URL: ADMIN_URL },
      binaries: { psql: PSQL },
    });
    const adapter = await postgresRotationAdapterFactory.create(
      { provider: "postgres", environment: "production", key: "POSTGRES_PASSWORD" },
      deps,
    );

    await expect(adapter.create("old-password")).rejects.toThrow(
      "Could not determine the PostgreSQL role",
    );
  });

  test("requires the psql client and admin URL before doing any work", async () => {
    const { deps: noPsql } = createFakeRotateDeps({
      env: { RELIC_POSTGRES_ADMIN_URL: ADMIN_URL },
    });
    await expect(
      postgresRotationAdapterFactory.create(
        { provider: "postgres", environment: "production", key: "DATABASE_URL" },
        noPsql,
      ),
    ).rejects.toThrow("psql");

    const { deps: noAdmin } = createFakeRotateDeps({ binaries: { psql: PSQL } });
    await expect(
      postgresRotationAdapterFactory.create(
        { provider: "postgres", environment: "production", key: "DATABASE_URL" },
        noAdmin,
      ),
    ).rejects.toThrow("RELIC_POSTGRES_ADMIN_URL");
  });

  test("reports psql failures without leaking the new or admin password", async () => {
    let password = "";
    const { deps } = createFakeRotateDeps({
      env: { RELIC_POSTGRES_ADMIN_URL: ADMIN_URL },
      binaries: { psql: PSQL },
      exec: () =>
        failExec(`psql: error: could not connect (password=${password}, admin=adminpass)`),
    });
    const adapter = (await postgresRotationAdapterFactory.create(
      { provider: "postgres", environment: "production", key: "DATABASE_URL" },
      deps,
    )) as PostgresAdapter;

    const oldValue = "postgres://app:oldpass@db.example.com:5432/appdb";
    const created = await adapter.create(oldValue);
    password = new URL(created.value).password;

    let error: unknown;
    try {
      await adapter.revoke(oldValue, created);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(RotationError);
    const message = (error as RotationError).message;
    expect(message).toContain("PostgreSQL rejected the password change");
    expect(message).not.toContain(password);
    expect(message).not.toContain("adminpass");
    expect(message).toContain("[redacted]");
  });
});
