import {
  type CreatedCredential,
  type RotateOptions,
  type RotationAdapter,
  type RotationAdapterFactory,
  type RotationDeps,
  RotationError,
} from "./types";

const ADMIN_URL_ENV = "RELIC_POSTGRES_ADMIN_URL";

interface PgConnectionInfo {
  user?: string;
  password?: string;
}

function parsePostgresUrl(value: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RotationError(`${label} is not a valid URL.`, {
      code: "USAGE",
      hint: "Use a postgres:// or postgresql:// connection URL.",
    });
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new RotationError(`${label} must use the postgres:// or postgresql:// scheme.`, {
      code: "USAGE",
      hint: "Use a postgres:// or postgresql:// connection URL.",
    });
  }
  return url;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function connectionInfo(url: URL): PgConnectionInfo {
  return {
    user: url.username ? decode(url.username) : undefined,
    password: url.password ? decode(url.password) : undefined,
  };
}

function connectionEnv(url: URL): Record<string, string> {
  const env: Record<string, string> = {};
  const { user, password } = connectionInfo(url);
  if (user) env.PGUSER = user;
  if (password) env.PGPASSWORD = password;
  if (url.hostname) env.PGHOST = url.hostname;
  if (url.port) env.PGPORT = url.port;
  const database = decode(url.pathname.replace(/^\//, ""));
  if (database) env.PGDATABASE = database;

  const parameterEnv: Record<string, string> = {
    sslmode: "PGSSLMODE",
    sslrootcert: "PGSSLROOTCERT",
    sslcert: "PGSSLCERT",
    sslkey: "PGSSLKEY",
    connect_timeout: "PGCONNECT_TIMEOUT",
    application_name: "PGAPPNAME",
  };
  for (const [parameter, envName] of Object.entries(parameterEnv)) {
    const value = url.searchParams.get(parameter);
    if (value) env[envName] = value;
  }
  return env;
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function generatePassword(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

function redact(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret.length > 0) result = result.replaceAll(secret, "[redacted]");
  }
  return result;
}

function lastLines(text: string, count = 5): string {
  return text
    .trim()
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .slice(-count)
    .join("\n");
}

function isPostgresUrl(value: string): boolean {
  return /^postgres(?:ql)?:\/\//i.test(value.trim());
}

function roleFromValue(value: string): string | undefined {
  if (!isPostgresUrl(value)) return undefined;
  return connectionInfo(parsePostgresUrl(value.trim(), "Secret value")).user;
}

function passwordFromCreated(created: CreatedCredential): string {
  if (isPostgresUrl(created.value)) {
    return (
      connectionInfo(parsePostgresUrl(created.value.trim(), "New secret value")).password ?? ""
    );
  }
  return created.value;
}

export class PostgresAdapter implements RotationAdapter {
  readonly id = "postgres" as const;
  readonly label = "PostgreSQL";

  constructor(
    private readonly deps: RotationDeps,
    private readonly psql: string,
    private readonly adminUrl: URL,
    private readonly adminPassword: string | undefined,
    private readonly explicitRole: string | undefined,
  ) {}

  private resolveRole(oldValue: string): string {
    const role = this.explicitRole ?? roleFromValue(oldValue);
    if (!role) {
      throw new RotationError("Could not determine the PostgreSQL role to rotate.", {
        code: "USAGE",
        hint: "Pass --postgres-role <role>, or store the secret as a postgres:// connection URL.",
      });
    }
    return role;
  }

  async create(oldValue: string): Promise<CreatedCredential> {
    const role = this.resolveRole(oldValue);
    const password = generatePassword();

    let value: string;
    if (isPostgresUrl(oldValue)) {
      const next = new URL(parsePostgresUrl(oldValue.trim(), "Secret value").toString());
      next.password = password;
      value = next.toString();
    } else {
      value = password;
    }

    const label = `PostgreSQL role "${role}" password`;
    return {
      value,
      oldCredentialLabel: label,
      newCredentialLabel: label,
      pendingUntilRevoke: true,
    };
  }

  async revoke(oldValue: string, created: CreatedCredential): Promise<void> {
    const role = this.resolveRole(oldValue);
    const password = passwordFromCreated(created);
    if (!password) {
      throw new RotationError("The new PostgreSQL password is missing.");
    }

    const sql = `ALTER ROLE ${quoteIdentifier(role)} WITH PASSWORD ${quoteLiteral(password)};\n`;
    const result = await this.deps.exec(this.psql, ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-w"], {
      env: connectionEnv(this.adminUrl),
      input: sql,
    });

    if (result.exitCode !== 0) {
      const detail = lastLines(
        redact(`${result.stderr}\n${result.stdout}`, [password, this.adminPassword ?? ""]),
      );
      throw new RotationError(
        detail
          ? `PostgreSQL rejected the password change:\n${detail}`
          : "PostgreSQL rejected the password change.",
      );
    }
  }
}

export const postgresRotationAdapterFactory: RotationAdapterFactory = {
  id: "postgres",
  label: "PostgreSQL",
  aliases: ["postgres", "postgresql", "pg"],
  async create(options: RotateOptions, deps: RotationDeps) {
    const adminUrlValue = deps.env[ADMIN_URL_ENV]?.trim();
    if (!adminUrlValue) {
      throw new RotationError(`PostgreSQL admin connection URL (${ADMIN_URL_ENV}) not found.`, {
        code: "AUTH",
        hint: `Set ${ADMIN_URL_ENV} to a connection URL for a role that can ALTER ROLE the target role.`,
      });
    }

    const adminUrl = parsePostgresUrl(adminUrlValue, ADMIN_URL_ENV);
    const psql = deps.which("psql");
    if (!psql) {
      throw new RotationError("The PostgreSQL client (psql) is not installed.", {
        code: "AUTH",
        hint: "Install the PostgreSQL client tools and make sure `psql` is on PATH.",
      });
    }

    return new PostgresAdapter(
      deps,
      psql,
      adminUrl,
      connectionInfo(adminUrl).password,
      options.postgresRole?.trim() || undefined,
    );
  },
};
