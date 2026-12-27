import { describe, expect, mock, test } from "bun:test";
import { PasswordPromptCancelledError } from "@repo/auth";
import { Command } from "commander";
import { type Connection, connectionFor } from "../lib/connect";
import type { VaultRecord } from "../lib/vault-store";
import { connect, type ConnectDeps, connectFailure, registerConnectCommands } from "./connect";

const ID = "00000000-0000-4000-8000-000000000001";
const SECRET = "synthetic-not-a-password";
const PG = { host: "DB.Example.test", username: "reader", database: "app", password: SECRET };
// Envelope header plus nonsense. No real key material or native key parsing.
const KEY = [
  "-----BEGIN OPENSSH PRIVATE KEY-----",
  "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABZmFrZQ==",
  "-----END OPENSSH PRIVATE KEY-----",
].join("\n");
const SSH = { host: "SSH.example.test", username: "dev", private_key: KEY, public_key: SECRET };

function item(
  fields: Record<string, string> = PG,
  kind: VaultRecord["kind"] = "database",
): VaultRecord {
  return { id: ID, name: SECRET, fields, kind, revision: 1, updatedAt: 1, links: [] };
}

function fixture(record = item(), answer = "connect\n") {
  const reply = mock((_prompt: string) => answer);
  const close = mock(() => {});
  const openTerminal = mock(() => ({ fd: 95, reply, close }));
  const hasSession = mock(async () => true);
  const getVaultItem = mock(async (_id: string) => record);
  const run = mock(async (_target: Connection, _tty: number) => {});
  const deps: ConnectDeps = {
    env: { PATH: "./bin", PGHOST: "unselected.test", SSH_AUTH_SOCK: "/unselected" },
    openTerminal,
    hasSession,
    getVaultItem,
    now: () => Date.parse("2026-01-01T00:00:00Z"),
    run,
  };
  return { deps, openTerminal, hasSession, getVaultItem, reply, run, close };
}

describe("connect consent", () => {
  test("takes one UUID, rejects options and passthrough, and redacts parser errors", async () => {
    for (const args of [[], [ID, "--yes"], [ID, `--password=${SECRET}`], [ID, "--", SECRET]]) {
      const program = new Command().enablePositionalOptions().exitOverride();
      registerConnectCommands(program);
      const command = program.commands[0]!;
      expect(command.name()).toBe("connect");
      expect(command.options).toHaveLength(0);
      const action = mock(() => {});
      command.action(action);
      await expect(program.parseAsync(["connect", ...args], { from: "user" })).rejects.toThrow(
        "Expected only `relic connect <id>` with a personal vault item UUID.",
      );
      expect(action).not.toHaveBeenCalled();
    }
  });

  test("invalid references and machine or remote sessions fail before opening a terminal", async () => {
    const f = fixture();
    for (const id of ["", "host.test", "latest", ID.replace("-4", "-1"), `${ID}\n`, `-${ID}`]) {
      await expect(connect(id, f.deps)).rejects.toThrow("UUID");
    }
    for (const name of [
      "CI",
      "GITHUB_ACTIONS",
      "RELIC_SERVICE_TOKEN",
      "RELIC_API_KEY",
      "RELIC_OIDC_TOKEN",
      "RELIC_PASSWORD",
      "SSH_TTY",
      "SSH_CONNECTION",
    ]) {
      await expect(connect(ID, { ...f.deps, env: { [name]: SECRET } })).rejects.toThrow(
        "local login",
      );
    }
    expect(f.openTerminal).not.toHaveBeenCalled();
    expect(f.hasSession).not.toHaveBeenCalled();
    expect(f.getVaultItem).not.toHaveBeenCalled();
  });

  test("refuses a missing terminal or personal session before reading the item", async () => {
    const f = fixture();
    await expect(connect(ID, { ...f.deps, openTerminal: () => undefined })).rejects.toThrow(
      "terminal",
    );
    await expect(connect(ID, { ...f.deps, hasSession: async () => false })).rejects.toThrow(
      "login",
    );
    expect(f.getVaultItem).not.toHaveBeenCalled();
    expect(f.close).toHaveBeenCalledTimes(1);
  });

  test("only the selected, saved item can reach the prompt", async () => {
    for (const record of [
      { ...item(), id: "00000000-0000-4000-8000-000000000002" },
      { ...item(), revision: 0 },
      item({ value: SECRET }, "secret"),
      item({ ...PG, expires_at: "2026-01-01T00:00:00Z" }),
    ]) {
      const f = fixture(record);
      await expect(connect(ID, f.deps)).rejects.toThrow();
      expect(f.reply).not.toHaveBeenCalled();
      expect(f.run).not.toHaveBeenCalled();
      expect(f.close).toHaveBeenCalledTimes(1);
    }
  });

  test("checks expiry again after confirmation", async () => {
    const f = fixture(item({ ...SSH, expires_at: "2026-01-01T00:00:01Z" }, "ssh"));
    let now = f.deps.now();
    f.deps.now = () => (now += 500);
    await expect(connect(ID, f.deps)).rejects.toThrow("expired");
    expect(f.reply).toHaveBeenCalledTimes(1);
    expect(f.run).not.toHaveBeenCalled();
  });

  test("decline, EOF and non-exact answers start no client", async () => {
    for (const answer of ["", "\n", "y\n", "connect", "connect\nextra\n"]) {
      const f = fixture(item(), answer);
      await expect(connect(ID, f.deps)).rejects.toThrow("Cancelled");
      expect(f.getVaultItem.mock.calls).toEqual([[ID]]);
      expect(f.run).not.toHaveBeenCalled();
      expect(f.close).toHaveBeenCalledTimes(1);
    }
  });

  test("names only the canonical endpoint and launches that snapshot on the same terminal", async () => {
    const f = fixture(item({ ...PG, port: "6432" }));
    await connect(ID, f.deps);
    expect(f.getVaultItem.mock.calls).toEqual([[ID]]);
    const prompt = f.reply.mock.calls[0]![0];
    expect(prompt).toContain(
      "PostgreSQL host: db.example.test\nPort: 6432\nAccount: reader\nDatabase: app",
    );
    expect(prompt).not.toContain(SECRET);
    expect(f.run.mock.calls).toEqual([
      [{ ...PG, host: "db.example.test", kind: "database", port: "6432" }, 95],
    ]);
    expect(f.close).toHaveBeenCalledTimes(1);
  });

  test("SSH uses only the selected key, with no title, public key or links", async () => {
    const f = fixture(item(SSH, "ssh"));
    await connect(ID, f.deps);
    const prompt = f.reply.mock.calls[0]![0];
    expect(prompt).toContain("SSH host: ssh.example.test\nPort: 22\nAccount: dev");
    expect(prompt).not.toContain(SECRET);
    expect(prompt).not.toContain("PRIVATE KEY");
    expect(f.run.mock.calls[0]![0]).toEqual({
      kind: "ssh",
      host: "ssh.example.test",
      port: "22",
      username: "dev",
      privateKey: `${KEY}\n`,
    });
  });

  test("a cancelled password prompt is named and opens nothing", async () => {
    const f = fixture();
    const getVaultItem = async (): Promise<never> => {
      throw new PasswordPromptCancelledError();
    };
    const message = await connect(ID, { ...f.deps, getVaultItem }).catch(connectFailure);
    expect(message).toBe("Cancelled. No password was entered.");
    expect(f.run).not.toHaveBeenCalled();
  });

  test("arbitrary store and client errors never reach diagnostics", async () => {
    const fail = async (): Promise<never> => {
      throw new Error(SECRET);
    };
    for (const overrides of [{ getVaultItem: fail }, { run: fail }]) {
      const f = fixture();
      const message = await connect(ID, { ...f.deps, ...overrides }).catch(connectFailure);
      expect(message).toContain("Connection failed");
      expect(message).not.toContain(SECRET);
      expect(f.close).toHaveBeenCalledTimes(1);
    }
  });
});

describe("destination validation", () => {
  test("accepts one restricted PostgreSQL URI and decodes only the password", () => {
    const url = "postgresql://reader:fake%40%3A%2F@DB.Example.test/app";
    expect(connectionFor(item({ url }))).toEqual({
      kind: "database",
      host: "db.example.test",
      port: "5432",
      username: "reader",
      database: "app",
      password: "fake@:/",
    });
    expect(connectionFor(item({ ...PG, host: "127.0.0.1" })).host).toBe("127.0.0.1");
  });

  test("refuses alternate targets, numeric aliases, controls, options and malformed ports", () => {
    for (const host of [
      "",
      "-oX.test",
      "ssh://foo.test",
      "user@foo.test",
      "/tmp/socket",
      "a.test,b.test",
      "foo.test:5555",
      "127.1",
      "0177.0.0.1",
      "0x7f000001",
      "a..test",
      "foo.test.",
      "foo.test\nX",
      "a b.test",
      "foo.test%2f",
      "ホスト.test",
      "foo.test\u001b[2J",
    ]) {
      expect(() => connectionFor(item({ ...PG, host }))).toThrow();
      expect(() => connectionFor(item({ ...SSH, host }, "ssh"))).toThrow();
    }
    const invalidFields: Record<string, string>[] = [
      { username: "-oX" },
      { username: "user\nUser foo" },
      { database: "service=foo" },
      { database: "postgresql://foo.test" },
      { password: "" },
      { password: "foo\0bar" },
      { port: "0" },
      { port: "00022" },
      { port: "65536" },
      { port: "22,23" },
      { options: "-c" },
    ];
    for (const bad of invalidFields) {
      expect(() => connectionFor(item({ ...PG, ...bad }))).toThrow();
    }
  });

  test("refuses query parameters, fragments, mixed sources and ambiguous URL components", () => {
    const valid = "postgres://u:fake@db.example.test/app";
    for (const url of [
      `${valid}?sslmode=disable`,
      `${valid}?service=other`,
      `${valid}#x`,
      `${valid}/..`,
      `${valid}%2fextra`,
      "postgres://u:p@a@b.test/app",
      "postgres://u:p%00@b.test/app",
      "postgres://u:%ZZ@b.test/app",
      "postgres://u:p@b%2etest/app",
      "mysql://u:p@b.test/app",
      "postgres://u:p@b.test:/app",
      "postgres://u:p@b.test:00001/app",
      "host=b.test user=u",
    ]) {
      expect(() => connectionFor(item({ url }))).toThrow();
    }
    expect(() => connectionFor(item({ ...PG, url: valid }))).toThrow();
  });

  test("SSH refuses passphrases, multiple keys, option-like accounts and extra settings", () => {
    const invalidFields: Record<string, string>[] = [
      { private_key: "not a key" },
      { private_key: `${KEY}\n${KEY}` },
      { private_key: KEY.replace("G5vbmU", "G5vbmX") },
      { passphrase: SECRET },
      { username: "-A" },
      { username: "a@other.test" },
      { port: "2222" },
      { command: "ignored" },
    ];
    for (const bad of invalidFields) {
      expect(() => connectionFor(item({ ...SSH, ...bad }, "ssh"))).toThrow();
    }
  });
});
