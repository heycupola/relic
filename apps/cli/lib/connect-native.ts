import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type Connection, ConnectError } from "./connect";

type Child = Pick<Bun.Subprocess, "exitCode" | "exited" | "kill">;
type IO = {
  stdin: number | "ignore" | Uint8Array;
  stdout: number | "ignore";
  stderr: number | "ignore";
  detached?: boolean;
  timeout?: number;
  killSignal?: "SIGKILL";
};

export interface ConnectRuntime {
  trusted(path: string): boolean;
  spawn(argv: string[], options: IO & { cwd: "/"; env: Record<string, string> }): Child;
  privateDirectory(): string;
  socketReady(path: string): boolean;
  sendDestination(path: string, data: string): boolean;
  cleanup(directory: string): void;
}

export const PSQL = [
  ...[19, 18, 17, 16].flatMap((version) => [
    `/usr/lib/postgresql/${version}/bin/psql`,
    `/usr/pgsql-${version}/bin/psql`,
    `/Library/PostgreSQL/${version}/bin/psql`,
  ]),
  "/usr/bin/psql",
  "/usr/local/bin/psql",
];

/** Verified TLS, SCRAM authentication and no password, history or certificate files. */
export function psqlEnvironment(
  target: Extract<Connection, { kind: "database" }>,
): Record<string, string> {
  return {
    HOME: "/dev/null",
    PGHOST: target.host,
    PGPORT: target.port,
    PGUSER: target.username,
    PGDATABASE: target.database,
    PGPASSWORD: target.password,
    PGPASSFILE: "/dev/null",
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: "system",
    PGSSLCERTMODE: "disable",
    PGGSSENCMODE: "disable",
    PGREQUIREAUTH: "scram-sha-256",
    PSQL_HISTORY: "/dev/null",
  };
}

// Reject symlinks, writable paths, set-id programs and script wrappers (e.g. pg_wrapper).
export function trusted(path: string): boolean {
  try {
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      const parent = lstatSync(dir);
      if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022) !== 0) return false;
      if (dir === "/") break;
    }
    const file = lstatSync(path);
    if (!file.isFile() || file.uid !== 0 || file.mode & 0o6022 || !(file.mode & 0o111)) {
      return false;
    }
    const fd = openSync(path, "r");
    try {
      const magic = Buffer.alloc(4);
      readSync(fd, magic);
      // ELF, Mach-O (64-bit) and universal Mach-O.
      return [0x7f454c46, 0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(magic.readUInt32BE());
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

// Send only two validated, non-secret identifiers through an in-memory FIFO. Even
// the hostname and account stay out of argv, and ssh never reads an existing config.
function sendDestination(path: string, data: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENXIO") return false; // no reader yet
    throw err;
  }
  try {
    if (!fstatSync(fd).isFIFO() || writeSync(fd, data) !== Buffer.byteLength(data)) {
      throw new ConnectError("Could not select the SSH destination.");
    }
    return true;
  } finally {
    closeSync(fd);
  }
}

const system: ConnectRuntime = {
  trusted,
  spawn: (argv, options) => Bun.spawn(argv, options),
  privateDirectory: () => mkdtempSync("/tmp/relic-connect-"),
  socketReady: (path) => lstatSync(path, { throwIfNoEntry: false })?.isSocket() === true,
  sendDestination,
  cleanup: (directory) => rmSync(directory, { recursive: true, force: true }),
};

async function ready(child: Child, check: () => boolean, signal: AbortSignal): Promise<void> {
  for (let i = 0; i < 150 && child.exitCode === null; i++) {
    signal.throwIfAborted();
    if (check()) return;
    await delay(20, undefined, { signal });
  }
  throw new ConnectError("The private SSH session could not start.");
}

async function successful(child: Child): Promise<void> {
  if ((await child.exited) !== 0) throw new ConnectError("The connection client failed.");
}

const SILENT: IO = { stdin: "ignore", stdout: "ignore", stderr: "ignore" };
const HELPER: IO = { ...SILENT, timeout: 5000, killSignal: "SIGKILL" };
const SSH_FLAGS = [
  "-a",
  "-x",
  "-t",
  "-e",
  "none",
  "-oBatchMode=yes",
  "-oPreferredAuthentications=publickey",
  "-oIdentityFile=none",
  "-oCertificateFile=none",
  "-oAddKeysToAgent=no",
  "-oStrictHostKeyChecking=yes",
  "-oUpdateHostKeys=no",
  "-oClearAllForwardings=yes",
  "-oPermitLocalCommand=no",
  "-oControlPath=none",
  "-oProxyCommand=none",
  "-oConnectTimeout=15",
];

/** The caller has already confirmed this immutable destination on the given terminal. */
export async function runClient(
  target: Connection,
  tty: number,
  signal: AbortSignal,
  runtime: ConnectRuntime,
): Promise<void> {
  const interactive = { stdin: tty, stdout: tty, stderr: tty };
  const children: Child[] = [];
  let directory: string | undefined;
  let forceStop: ReturnType<typeof setTimeout> | undefined;
  const stop = (how: NodeJS.Signals) => {
    for (const child of children) {
      if (child.exitCode !== null) continue;
      try {
        child.kill(how);
      } catch {
        // It may have exited between the status check and signal.
      }
    }
  };
  const cancel = () => {
    stop("SIGTERM");
    forceStop ??= setTimeout(() => stop("SIGKILL"), 1000);
  };
  const start = (argv: string[], env: Record<string, string>, io: IO) => {
    signal.throwIfAborted();
    const child = runtime.spawn(argv, { cwd: "/", env, ...io });
    children.push(child);
    return child;
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    if (target.kind === "database") {
      const psql = PSQL.find(runtime.trusted);
      if (!psql) throw new ConnectError("No trusted native psql client was found.");
      await successful(
        start([psql, "-X", "-w", "-n", "-P", "pager=off"], psqlEnvironment(target), interactive),
      );
      return;
    }

    const ssh = "/usr/bin/ssh";
    const agent = "/usr/bin/ssh-agent";
    const add = "/usr/bin/ssh-add";
    const fifo = "/usr/bin/mkfifo";
    if (![ssh, agent, add, fifo].every(runtime.trusted)) {
      throw new ConnectError("Trusted system OpenSSH clients and mkfifo are required.");
    }
    directory = runtime.privateDirectory();
    const socket = `${directory}/agent`;
    const pipe = `${directory}/target`;
    const env = { SSH_AUTH_SOCK: socket, SSH_ASKPASS_REQUIRE: "never" };
    await successful(start([fifo, "-m", "600", pipe], {}, HELPER));
    // Foreground mode gives us the actual agent process. Bound key lifetime even
    // if this process receives an uncatchable signal.
    const server = start([agent, "-D", "-t", "60", "-a", socket], {}, SILENT);
    await ready(server, () => runtime.socketReady(socket), signal);
    const key = Buffer.from(target.privateKey);
    try {
      const loader = start([add, "-q", "-k", "-t", "60", "-"], env, {
        ...HELPER,
        stdin: key,
        detached: true, // no controlling terminal for passphrase prompts
      });
      await successful(loader);
    } finally {
      key.fill(0);
    }
    if (server.exitCode !== null) throw new ConnectError("The private SSH agent stopped.");
    const client = start(
      [ssh, "-F", pipe, ...SSH_FLAGS, "-p", target.port, "--", "relic.invalid"],
      { ...env, TERM: "xterm-256color" },
      interactive,
    );
    const config = `HostName ${target.host}\nUser ${target.username}\n`;
    await ready(client, () => runtime.sendDestination(pipe, config), signal);
    await Promise.race([
      successful(client),
      server.exited.then(() => {
        throw new ConnectError("The private SSH agent stopped.");
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    await Promise.allSettled(children.map((child) => child.exited));
    clearTimeout(forceStop);
    if (directory) runtime.cleanup(directory);
  }
}

export async function runNativeConnection(target: Connection, tty: number): Promise<void> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
  for (const signal of signals) process.on(signal, cancel);
  try {
    await runClient(target, tty, controller.signal, system);
  } finally {
    for (const signal of signals) process.off(signal, cancel);
  }
}
