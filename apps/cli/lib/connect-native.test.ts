import { expect, test } from "bun:test";
import type { Connection } from "./connect";
import { type ConnectRuntime, runClient } from "./connect-native";

const TTY = 95;
const PG: Connection = {
  kind: "database",
  host: "db.example.test",
  username: "reader",
  port: "5432",
  database: "app",
  password: "synthetic-password",
};
const SSH: Connection = {
  kind: "ssh",
  host: "ssh.example.test",
  username: "operator",
  port: "22",
  privateKey: "synthetic-stdin-only\n",
};

// Simulate every process, descriptor and filesystem operation. Nothing reaches the OS.
function fake(fail?: string) {
  const calls: { argv: string[]; options: Parameters<ConnectRuntime["spawn"]>[1] }[] = [];
  const running = new Map<string, (code: number) => void>();
  const killed: string[] = [];
  const removed: string[] = [];
  const destinations: string[][] = [];
  const inputs: [string, string][] = [];
  const controller = new AbortController();
  let directories = 0;
  const runtime: ConnectRuntime = {
    trusted: (path) => path.startsWith("/usr/bin/"),
    privateDirectory: () => `/tmp/relic-connect-mock${++directories}`,
    socketReady: (path) => path === `/tmp/relic-connect-mock${directories}/agent`,
    cleanup: (dir) => removed.push(dir),
    spawn(argv, options) {
      calls.push({ argv, options });
      const name = argv[0]!.split("/").at(-1)!;
      if (options.stdin instanceof Uint8Array) {
        inputs.push([name, new TextDecoder().decode(options.stdin)]);
      }
      if (fail === `spawn:${name}`) throw new Error("synthetic launch failure");
      const { promise: exited, resolve } = Promise.withResolvers<number>();
      let status: number | null = null;
      const finish = (code: number) => {
        status = code;
        running.delete(name);
        resolve(code);
      };
      if (name === fail) finish(1);
      else if (name === "ssh-agent" || name === "ssh") running.set(name, finish);
      else finish(0);
      return {
        get exitCode() {
          return status;
        },
        exited,
        kill() {
          killed.push(name);
          finish(143);
        },
      };
    },
    sendDestination(path, data) {
      destinations.push([path, data]);
      if (fail === "pipe") throw new Error("synthetic pipe failure");
      if (fail === "interrupt") controller.abort();
      else if (fail === "agent-died") running.get("ssh-agent")!(1);
      else running.get("ssh")!(fail === "session" ? 1 : 0);
      return true;
    },
  };
  const run = (target: Connection) => runClient(target, TTY, controller.signal, runtime);
  return { calls, running, killed, removed, destinations, inputs, runtime, run, controller };
}

test("psql receives individual fields only in its isolated environment with verified TLS", async () => {
  const f = fake();
  await f.run(PG);
  expect(f.calls).toEqual([
    {
      argv: ["/usr/bin/psql", "-X", "-w", "-n", "-P", "pager=off"],
      options: {
        cwd: "/",
        stdin: TTY,
        stdout: TTY,
        stderr: TTY,
        env: {
          HOME: "/dev/null",
          PGHOST: PG.host,
          PGPORT: PG.port,
          PGUSER: PG.username,
          PGDATABASE: PG.database,
          PGPASSWORD: PG.password,
          PGPASSFILE: "/dev/null",
          PGSSLMODE: "verify-full",
          PGSSLROOTCERT: "system",
          PGSSLCERTMODE: "disable",
          PGGSSENCMODE: "disable",
          PGREQUIREAUTH: "scram-sha-256",
          PSQL_HISTORY: "/dev/null",
        },
      },
    },
  ]);
  expect(f.removed).toHaveLength(0);
  await expect(fake("psql").run(PG)).rejects.toThrow("failed");
});

test("missing trusted executables and prior cancellation never fall back to PATH", async () => {
  for (const target of [SSH, PG]) {
    const f = fake();
    f.runtime.trusted = () => false;
    await expect(f.run(target)).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
    expect(f.removed).toHaveLength(0);
  }
  const f = fake();
  f.controller.abort();
  await expect(f.run(SSH)).rejects.toThrow();
  expect(f.calls).toHaveLength(0);
});

test("SSH uses a private foreground agent and loads only the selected key via stdin", async () => {
  const f = fake();
  await f.run(SSH);
  const dir = "/tmp/relic-connect-mock1";
  const env = { SSH_AUTH_SOCK: `${dir}/agent`, SSH_ASKPASS_REQUIRE: "never" };
  expect(f.calls.map((c) => c.argv[0])).toEqual([
    "/usr/bin/mkfifo",
    "/usr/bin/ssh-agent",
    "/usr/bin/ssh-add",
    "/usr/bin/ssh",
  ]);
  for (const { argv, options } of f.calls) {
    expect(options.cwd).toBe("/");
    for (const value of [SSH.privateKey, SSH.username, SSH.host, PG.password]) {
      expect(JSON.stringify([argv, options.env])).not.toContain(value.trim());
    }
  }
  for (const { options } of f.calls.slice(0, 3)) {
    expect(options.stdout).toBe("ignore");
    expect(options.stderr).toBe("ignore");
  }
  expect(f.calls[0]!.argv).toEqual(["/usr/bin/mkfifo", "-m", "600", `${dir}/target`]);
  expect(f.calls[1]!.argv).toEqual(["/usr/bin/ssh-agent", "-D", "-t", "60", "-a", `${dir}/agent`]);
  expect(f.calls[1]!.options.env).toEqual({});
  const loader = f.calls[2]!;
  expect(loader.argv).toEqual(["/usr/bin/ssh-add", "-q", "-k", "-t", "60", "-"]);
  expect(loader.options.env).toEqual(env);
  expect(loader.options.detached).toBe(true);
  expect(f.inputs).toEqual([["ssh-add", SSH.privateKey]]);
  expect(loader.options.stdin).toEqual(Buffer.alloc(SSH.privateKey.length));
  const client = f.calls[3]!;
  expect(client.options).toEqual({
    cwd: "/",
    stdin: TTY,
    stdout: TTY,
    stderr: TTY,
    env: { ...env, TERM: "xterm-256color" },
  });
  expect(client.argv.slice(1, 3)).toEqual(["-F", `${dir}/target`]);
  expect(client.argv).toEqual(
    expect.arrayContaining([
      "-a",
      "-x",
      "-t",
      "-e",
      "none",
      "-oBatchMode=yes",
      "-oPreferredAuthentications=publickey",
      "-oIdentityFile=none",
      "-oCertificateFile=none",
      "-oStrictHostKeyChecking=yes",
      "-oUpdateHostKeys=no",
      "-oClearAllForwardings=yes",
      "-oPermitLocalCommand=no",
      "-oControlPath=none",
      "-oProxyCommand=none",
    ]),
  );
  expect(client.argv.slice(-4)).toEqual(["-p", "22", "--", "relic.invalid"]);
  expect(f.destinations).toEqual([[`${dir}/target`, "HostName ssh.example.test\nUser operator\n"]]);
  expect(f.killed).toEqual(["ssh-agent"]);
  expect(f.removed).toEqual([dir]);
  expect(f.running.size).toBe(0);
  await f.run(SSH);
  expect(f.calls[6]!.options.env.SSH_AUTH_SOCK).not.toBe(env.SSH_AUTH_SOCK);
});

test("setup, key, session and interrupt failures reap processes and remove only the private directory", async () => {
  for (const stage of [
    "mkfifo",
    "ssh-agent",
    "spawn:ssh-add",
    "ssh-add",
    "spawn:ssh",
    "ssh",
    "pipe",
    "session",
    "agent-died",
    "interrupt",
  ]) {
    const f = fake(stage);
    await expect(f.run(SSH)).rejects.toThrow();
    expect(f.running.size).toBe(0);
    expect(f.removed).toEqual(["/tmp/relic-connect-mock1"]);
    if (stage === "ssh-add" || stage === "spawn:ssh-add") {
      expect(f.calls).toHaveLength(3);
      expect(f.calls[2]!.options.stdin).toEqual(Buffer.alloc(SSH.privateKey.length));
      expect(f.killed).toEqual(["ssh-agent"]);
    }
    if (stage === "interrupt" || stage === "pipe") expect(f.killed).toContain("ssh");
  }
});
