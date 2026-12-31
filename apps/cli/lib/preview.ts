import { api, type Id } from "@repo/backend";
import {
  MAX_PREVIEW_TTL_MS,
  MIN_PREVIEW_TTL_MS,
  PREVIEW_SOURCE_ENVIRONMENT_SLUGS as PREVIEW_SOURCE_ENVIRONMENTS,
  validatePreviewKeys,
} from "@repo/backend/convex/lib/previewSchema";
import { decryptSecret, unwrapAESKeyWithRSA } from "@repo/crypto";
import type { ConvexHttpClient } from "convex/browser";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export { MAX_PREVIEW_TTL_MS, MIN_PREVIEW_TTL_MS, PREVIEW_SOURCE_ENVIRONMENTS };

const DURATION_UNITS: Record<string, number> = { m: MINUTE_MS, h: HOUR_MS, d: DAY_MS };

export class PreviewInputError extends Error {}

export type WithClient = <T>(fn: (client: ConvexHttpClient) => Promise<T>) => Promise<T>;

export interface PreviewSummary {
  id: string;
  name: string;
  sourceEnvironment: string;
  folder: string | null;
  keys: string[];
  expiresAt: number;
  createdAt: number;
}

export interface ResolvedPreview {
  name: string;
  expiresAt: number;
  encryptedProjectKey: string;
  encryptedPrivateKey: string;
  salt: string;
  /** Absent from older backends. */
  publicKey?: string;
  /** Absent from backends that predate location-bound values. */
  environmentId?: string;
  folderId?: string | null;
  secrets: Array<{ key: string; encryptedValue: string }>;
}

export interface CreatePreviewInput {
  projectId: string;
  name: string;
  sourceEnvironment: string;
  folder?: string;
  keys: string[];
  ttlMs: number;
}

/** Parses `30m`, `24h` or `7d`; the server enforces the same bounds. */
export function parseExpiry(input: string): number {
  const match = /^(\d{1,4})([mhd])$/.exec(input.trim().toLowerCase());
  const ttlMs = match ? Number(match[1]) * DURATION_UNITS[match[2]!]! : Number.NaN;
  if (!Number.isInteger(ttlMs) || ttlMs < MIN_PREVIEW_TTL_MS || ttlMs > MAX_PREVIEW_TTL_MS) {
    throw new PreviewInputError(
      "--expires must be a duration between 5m and 7d, such as 30m, 24h or 7d.",
    );
  }
  return ttlMs;
}

export function parseKeyList(input: string): string[] {
  const keys = input.split(",").map((key) => key.trim());
  if (keys.length === 0 || keys.some((key) => key.length === 0)) {
    throw new PreviewInputError("--keys must be a comma-separated list of secret names.");
  }
  if (keys.some((key) => key.includes("*"))) {
    throw new PreviewInputError(
      "--keys must name each secret explicitly; wildcards are not allowed.",
    );
  }
  if (new Set(keys).size !== keys.length) {
    throw new PreviewInputError("--keys contains a duplicate name.");
  }
  const error = validatePreviewKeys(keys);
  if (error) throw new PreviewInputError(error);
  return keys;
}

export function assertPreviewSource(environment: string): string {
  const normalized = environment.trim().toLowerCase();
  if (!(PREVIEW_SOURCE_ENVIRONMENTS as readonly string[]).includes(normalized)) {
    throw new PreviewInputError(
      `Previews can only select from ${PREVIEW_SOURCE_ENVIRONMENTS.join(", ")} environments.`,
    );
  }
  return normalized;
}

export function formatRemaining(expiresAt: number, now = Date.now()): string {
  const remaining = expiresAt - now;
  if (remaining <= 0) return "expired";
  if (remaining >= DAY_MS)
    return `${Math.floor(remaining / DAY_MS)}d ${Math.floor((remaining % DAY_MS) / HOUR_MS)}h`;
  if (remaining >= HOUR_MS)
    return `${Math.floor(remaining / HOUR_MS)}h ${Math.floor((remaining % HOUR_MS) / MINUTE_MS)}m`;
  return `${Math.max(1, Math.floor(remaining / MINUTE_MS))}m`;
}

function toProjectId(projectId: string): Id<"project"> {
  return projectId as Id<"project">;
}

function toSummary(preview: PreviewSummary): PreviewSummary {
  return { ...preview, id: String(preview.id) };
}

export function createPreviewApi(withClient: WithClient) {
  return {
    async create(input: CreatePreviewInput): Promise<PreviewSummary> {
      const result = await withClient((client) =>
        client.mutation(api.preview.create, { ...input, projectId: toProjectId(input.projectId) }),
      );
      return toSummary(result);
    },

    async list(projectId: string): Promise<PreviewSummary[]> {
      const result = await withClient((client) =>
        client.query(api.preview.list, { projectId: toProjectId(projectId) }),
      );
      return result.map(toSummary);
    },

    async remove(projectId: string, name: string): Promise<boolean> {
      const result = await withClient((client) =>
        client.mutation(api.preview.remove, { projectId: toProjectId(projectId), name }),
      );
      return result.deleted;
    },

    /** Always a fresh authenticated fetch: preview values and keys are never cached. */
    async resolve(projectId: string, name: string): Promise<ResolvedPreview> {
      return await withClient((client) =>
        client.mutation(api.preview.resolve, { projectId: toProjectId(projectId), name }),
      );
    },
  };
}

export type PreviewApi = ReturnType<typeof createPreviewApi>;

/** Decrypts only the selected ciphertexts the server returned for this preview. */
export async function decryptPreview(
  resolved: ResolvedPreview,
  privateKey: CryptoKey,
): Promise<Record<string, string>> {
  if (!Number.isSafeInteger(resolved.expiresAt) || resolved.expiresAt <= Date.now()) {
    throw new PreviewInputError("This preview has expired.");
  }
  const keys = resolved.secrets.map((s) => s.key);
  if (new Set(keys).size !== keys.length)
    throw new PreviewInputError("Preview returned a key more than once.");
  const error = validatePreviewKeys(keys);
  if (error) throw new PreviewInputError(error);
  const projectKey = await unwrapAESKeyWithRSA(resolved.encryptedProjectKey, privateKey);

  const env: Record<string, string> = {};
  for (const secret of resolved.secrets) {
    try {
      env[secret.key] = await decryptSecret(projectKey, secret.encryptedValue, {
        key: secret.key,
        environmentId: resolved.environmentId,
        folderId: resolved.folderId,
      });
    } catch {
      throw new Error(`Failed to decrypt ${secret.key} for this preview.`);
    }
  }
  return env;
}
