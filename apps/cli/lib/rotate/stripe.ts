import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from "node:crypto";
import {
  type CreatedCredential,
  type RotateOptions,
  type RotationAdapter,
  type RotationAdapterFactory,
  type RotationDeps,
  RotationError,
} from "./types";

const STRIPE_API_BASE = "https://api.stripe.com";
const STRIPE_API_VERSION = "2026-12-16.preview";
const ADMIN_KEY_ENV = "RELIC_STRIPE_ADMIN_KEY";
const CONTEXT_ENV = "RELIC_STRIPE_CONTEXT";

interface StripeApiKey {
  id?: string;
  name?: string;
  status?: string;
  permissions?: unknown;
  expired_at?: number | null;
  deleted?: boolean;
}

interface StripeListResponse {
  data?: StripeApiKey[];
  items?: StripeApiKey[];
}

interface StripeAdapterConfig {
  adminKey: string;
  context?: string;
  keyName: string;
  oldKeyId?: string;
  permissions?: string[];
}

function parsePermissions(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const list = value
    .split(",")
    .map((permission) => permission.trim())
    .filter((permission) => permission.length > 0);
  if (list.length === 0) {
    throw new RotationError("--stripe-permissions must list at least one permission.", {
      code: "USAGE",
      hint: "Example: --stripe-permissions customer_read,charge_write.",
    });
  }
  return [...new Set(list)];
}

function permissionsFromKey(key: StripeApiKey): string[] {
  if (!Array.isArray(key.permissions)) return [];
  return key.permissions.filter(
    (permission): permission is string => typeof permission === "string" && permission.length > 0,
  );
}

function validateRestrictedKey(value: string): string {
  const trimmed = value.trim();
  if (!/^rk_(?:test|live)_\S+$/.test(trimmed)) {
    throw new RotationError(
      "Stripe rotation expects a restricted API key (rk_live_... or rk_test_...).",
      {
        code: "USAGE",
        hint: "Store the restricted key value in this secret, or choose another --provider.",
      },
    );
  }
  return trimmed;
}

function mask(value: string): string {
  return `…${value.slice(-4)}`;
}

function isActiveKey(key: StripeApiKey, now: number): boolean {
  if (key.deleted) return false;
  if (key.status && key.status !== "active") return false;
  if (typeof key.expired_at === "number" && key.expired_at <= now) return false;
  return true;
}

function unwrapKey(response: unknown): StripeApiKey & Record<string, unknown> {
  if (!response || typeof response !== "object") {
    throw new RotationError("Stripe returned an unexpected response.");
  }
  const record = response as Record<string, unknown>;
  if (record.data && typeof record.data === "object" && !Array.isArray(record.data)) {
    return record.data as StripeApiKey & Record<string, unknown>;
  }
  return record as StripeApiKey & Record<string, unknown>;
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

function decryptJwe(compact: string, privateKeyPem: string): string {
  const parts = compact.split(".");
  if (parts.length !== 5) {
    throw new RotationError("Stripe returned an invalid encrypted key token.");
  }
  const [protectedHeader, encryptedKey, iv, ciphertext, tag] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];

  let header: { alg?: string; enc?: string };
  try {
    header = JSON.parse(Buffer.from(protectedHeader, "base64url").toString("utf8")) as {
      alg?: string;
      enc?: string;
    };
  } catch {
    throw new RotationError("Stripe returned an invalid encrypted key header.");
  }
  if (header.alg !== "RSA-OAEP-256" || header.enc !== "A256GCM") {
    throw new RotationError(
      `Stripe returned an unsupported key encryption (${header.alg ?? "unknown"}/${header.enc ?? "unknown"}).`,
    );
  }

  try {
    const cek = privateDecrypt(
      {
        key: privateKeyPem,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(encryptedKey, "base64url"),
    );
    const decipher = createDecipheriv("aes-256-gcm", cek, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(protectedHeader, "ascii"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (err) {
    throw new RotationError(
      `Could not decrypt the new Stripe key token: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function extractToken(key: Record<string, unknown>, privateKeyPem: string): string {
  const secretKey = (key.secret_key ?? key.secretKey) as Record<string, unknown> | undefined;
  const token = secretKey?.token ?? key.token;
  if (typeof token === "string" && token.length > 0) return token;

  const encrypted = (secretKey?.encrypted_secret ?? secretKey?.encryptedSecret) as
    | Record<string, unknown>
    | undefined;
  const ciphertext = encrypted?.ciphertext ?? secretKey?.ciphertext;
  if (typeof ciphertext === "string" && ciphertext.length > 0) {
    return decryptJwe(ciphertext, privateKeyPem);
  }

  throw new RotationError("Stripe did not return a key token.");
}

export class StripeRestrictedKeyAdapter implements RotationAdapter {
  readonly id = "stripe" as const;
  readonly label = "Stripe";

  constructor(
    private readonly deps: RotationDeps,
    private readonly config: StripeAdapterConfig,
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    query: Record<string, string> = {},
  ): Promise<T> {
    const url = new URL(path, STRIPE_API_BASE);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.adminKey}`,
      "Content-Type": "application/json",
      "Stripe-Version": STRIPE_API_VERSION,
    };
    if (this.config.context) headers["Stripe-Context"] = this.config.context;

    const response = await this.deps.fetch(url.toString(), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: unknown;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }

    if (!response.ok) {
      const error = (parsed as { error?: { message?: string; code?: string } } | undefined)?.error;
      const message = redact(
        error?.message ?? (text ? lastLines(text) : `HTTP ${response.status}`),
        [this.config.adminKey],
      );
      if (response.status === 401 || response.status === 403) {
        throw new RotationError(`Stripe rejected the admin key: ${message}`, {
          code: "AUTH",
          hint: `Check ${ADMIN_KEY_ENV}, ${CONTEXT_ENV}, and that the key has the api_key_write permission.`,
        });
      }
      throw new RotationError(`Stripe API ${method} ${path} failed: ${message}`);
    }

    return (parsed ?? {}) as T;
  }

  private async resolveOldKey(now: number): Promise<StripeApiKey> {
    if (this.config.oldKeyId) {
      const response = await this.request<unknown>(
        "GET",
        `/v2/iam/api_keys/${encodeURIComponent(this.config.oldKeyId)}`,
      );
      return unwrapKey(response);
    }

    const response = await this.request<StripeListResponse>("GET", "/v2/iam/api_keys", undefined, {
      limit: "100",
    });
    const keys = response.data ?? response.items ?? [];
    const matches = keys.filter((key) => key.name === this.config.keyName && isActiveKey(key, now));
    if (matches.length === 0) {
      throw new RotationError(
        `No active Stripe API key named "${this.config.keyName}" was found.`,
        {
          code: "USAGE",
          hint: "Pass --stripe-key-id <id>, or --stripe-key-name <name> matching the key in the Stripe Dashboard.",
        },
      );
    }
    if (matches.length > 1) {
      const ids = matches
        .map((key) => key.id)
        .filter(Boolean)
        .join(", ");
      throw new RotationError(
        `More than one active Stripe API key is named "${this.config.keyName}"${ids ? ` (${ids})` : ""}.`,
        {
          code: "USAGE",
          hint: "Pass --stripe-key-id <id> to choose one.",
        },
      );
    }
    return matches[0]!;
  }

  async create(oldValue: string): Promise<CreatedCredential> {
    const oldKeyValue = validateRestrictedKey(oldValue);
    const now = (this.deps.now ?? Date.now)();
    const oldKey = await this.resolveOldKey(now);
    const oldKeyId = oldKey.id ?? this.config.oldKeyId;
    if (!oldKeyId) {
      throw new RotationError("Stripe did not identify the existing API key.");
    }

    const permissions = this.config.permissions ?? permissionsFromKey(oldKey);
    if (permissions.length === 0) {
      throw new RotationError("Could not determine the Stripe key permissions to copy.", {
        code: "USAGE",
        hint: "Pass --stripe-permissions <comma-separated list> with the same permissions as the old key.",
      });
    }

    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });

    const response = await this.request<unknown>("POST", "/v2/iam/api_keys", {
      type: "secret_key",
      name: this.config.keyName,
      permissions,
      public_key: { pem_key: { data: publicKey, algorithm: "RSA" } },
    });
    const newKey = unwrapKey(response);
    const token = extractToken(newKey, privateKey);
    const newKeyId = newKey.id;

    return {
      value: token,
      oldCredentialLabel: `Stripe restricted key ${oldKeyId} (${mask(oldKeyValue)})`,
      newCredentialLabel: `Stripe restricted key ${newKeyId ?? "created"} (${mask(token)})`,
      oldCredentialId: oldKeyId,
      newCredentialId: newKeyId,
    };
  }

  async revoke(_oldValue: string, created: CreatedCredential): Promise<void> {
    if (!created.oldCredentialId) {
      throw new RotationError("The old Stripe API key ID is missing.");
    }
    await this.request(
      "POST",
      `/v2/iam/api_keys/${encodeURIComponent(created.oldCredentialId)}/expire`,
    );
  }

  async discard(created: CreatedCredential): Promise<void> {
    if (!created.newCredentialId) return;
    try {
      await this.request(
        "POST",
        `/v2/iam/api_keys/${encodeURIComponent(created.newCredentialId)}/expire`,
      );
    } catch {
      // Best-effort cleanup only.
    }
  }
}

export const stripeRotationAdapterFactory: RotationAdapterFactory = {
  id: "stripe",
  label: "Stripe",
  aliases: ["stripe"],
  async create(options: RotateOptions, deps: RotationDeps) {
    const adminKey = deps.env[ADMIN_KEY_ENV]?.trim();
    if (!adminKey) {
      throw new RotationError("Stripe admin key not found.", {
        code: "AUTH",
        hint: `Set ${ADMIN_KEY_ENV} to a Stripe key with the api_key_write permission.`,
      });
    }

    return new StripeRestrictedKeyAdapter(deps, {
      adminKey,
      context: options.stripeContext?.trim() || deps.env[CONTEXT_ENV]?.trim() || undefined,
      keyName: options.stripeKeyName?.trim() || `relic-${options.key.toLowerCase()}`,
      oldKeyId: options.stripeKeyId?.trim() || undefined,
      permissions: parsePermissions(options.stripePermissions),
    });
  },
};
