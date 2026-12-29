import { isIPv4 } from "node:net";
import { EXPIRES_AT_FIELD, parseVaultFields } from "./vault-model";
import type { VaultRecord } from "./vault-store";

type Endpoint = { host: string; port: string; username: string };
export type Connection = Endpoint &
  ({ kind: "database"; database: string; password: string } | { kind: "ssh"; privateKey: string });

/** Only fixed, local diagnostics may reach the terminal. */
export class ConnectError extends Error {}

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const PG_URL =
  /^postgres(?:ql)?:\/\/([\w.-]+):([\w.~%-]+)@([A-Za-z0-9.-]+)(?::(\d{1,5}))?\/([\w.-]+)$/;

function canonicalHost(value: string | undefined): string {
  if (value && value.length <= 253) {
    if (isIPv4(value)) return value;
    const labels = value.split(".");
    if (
      labels.every((label) => LABEL.test(label)) &&
      (value.toLowerCase() === "localhost" ||
        (labels.length > 1 && /^[A-Za-z]/.test(labels.at(-1)!)))
    ) {
      return value.toLowerCase();
    }
  }
  throw new ConnectError("Use one DNS name, localhost or a canonical IPv4 address.");
}

function invalidDatabase(): never {
  throw new ConnectError(
    "Use PostgreSQL host, username, database and password fields, or one PostgreSQL URL without options.",
  );
}

function databaseConnection(fields: Record<string, string>): Connection {
  let { host, username, password, database, port } = fields;
  if (fields.url !== undefined) {
    if (Object.keys(fields).some((key) => key !== "url" && key !== EXPIRES_AT_FIELD)) {
      invalidDatabase();
    }
    // Do not let URL normalization or libpq reinterpret the authority, path or options.
    const match = PG_URL.exec(fields.url);
    if (!match) invalidDatabase();
    [, username, password, host, port, database] = match;
    try {
      password = decodeURIComponent(password!);
    } catch {
      invalidDatabase();
    }
  }
  port ??= "5432";
  if (
    !username ||
    !NAME.test(username) ||
    !database ||
    !NAME.test(database) ||
    !password ||
    // oxlint-disable-next-line no-control-regex
    /[\x00-\x1f\x7f-\x9f]/.test(password) ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535
  ) {
    invalidDatabase();
  }
  return { kind: "database", host: canonicalHost(host), port, username, database, password };
}

// libpq options that only pick how the connection is encrypted. A lease always verifies TLS.
const TLS_OPTIONS = new Set(["sslmode", "channel_binding"]);

export function isPostgresUrl(value: string): boolean {
  return /^postgres(?:ql)?:\/\//i.test(value);
}

/** The connection in a project secret. Its TLS options are dropped, any other option is refused. */
export function connectionForUrl(value: string): Extract<Connection, { kind: "database" }> {
  const [url = "", query, ...rest] = value.trim().split("?");
  if (rest.length > 0 || query?.split("&").some((pair) => !TLS_OPTIONS.has(pair.split("=")[0]!))) {
    throw new ConnectError(
      "The PostgreSQL URL has options that a lease can't keep. Use one with only sslmode or channel_binding.",
    );
  }
  const target = databaseConnection({ url });
  if (target.kind !== "database") invalidDatabase();
  return target;
}

// OpenSSH envelope: cipher "none", KDF "none", empty KDF options and exactly one key.
// ssh-add performs the actual key parsing, without a terminal or an askpass helper.
const SINGLE_KEY = Buffer.from(
  "openssh-key-v1\0\0\0\0\x04none\0\0\0\x04none\0\0\0\0\0\0\0\x01",
).toString("base64");

export function connectionFor(item: VaultRecord): Connection {
  if (item.kind !== "database" && item.kind !== "ssh") {
    throw new ConnectError("Select a personal PostgreSQL or SSH item.");
  }
  const fields = parseVaultFields(item.kind, item.fields);
  if (item.kind === "database") return databaseConnection(fields);

  const { host, username, passphrase } = fields;
  const key = fields.private_key!.replaceAll("\r\n", "\n");
  const body =
    /^-----BEGIN OPENSSH PRIVATE KEY-----\n([A-Za-z0-9+/\n]+={0,2})\n-----END OPENSSH PRIVATE KEY-----\n?$/
      .exec(key)?.[1]
      ?.replaceAll("\n", "");
  if (
    !username ||
    !NAME.test(username) ||
    passphrase !== undefined ||
    !body?.startsWith(SINGLE_KEY) ||
    body.length <= SINGLE_KEY.length ||
    body.length % 4 !== 0
  ) {
    throw new ConnectError("SSH needs a host, username and one unencrypted OpenSSH private key.");
  }
  return {
    kind: "ssh",
    host: canonicalHost(host),
    username,
    port: "22",
    privateKey: key.endsWith("\n") ? key : `${key}\n`,
  };
}

export function connectionPrompt(target: Connection): string {
  const service = target.kind === "database" ? "PostgreSQL" : "SSH";
  const database =
    target.kind === "database"
      ? `\nDatabase: ${target.database}\npsql will receive the password in its process environment.`
      : "";
  return `${service} host: ${target.host}\nPort: ${target.port}\nAccount: ${target.username}${database}`;
}
