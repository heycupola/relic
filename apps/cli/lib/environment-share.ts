import type { api } from "@repo/backend";
import { fingerprintPublicKey } from "@repo/backend/convex/lib/accessRequestSchema";
import {
  createProjectKey,
  decryptSecret,
  decryptWithAES,
  encryptWithAES,
  unwrapAESKeyWithRSA,
} from "@repo/crypto";
import type { FunctionReturnType } from "convex/server";
import type { ConsentAction } from "./desktop-consent";
import type { JsonErrorCode } from "./json";
import { isSafeOutputKey, projectProfile, type ResolvedProfile } from "./profiles";

export type EnvironmentReview = FunctionReturnType<typeof api.environmentShare.review>;
export type EnvironmentDelivery = FunctionReturnType<typeof api.environmentShare.resolve>;
export type EnvironmentPage = FunctionReturnType<typeof api.environmentShare.list>;
type Descriptor = EnvironmentReview["descriptor"];
type Location = EnvironmentDelivery["entries"][number];
type Identity = { id: string; publicKey: string };
type Envelope = Pick<EnvironmentDelivery, "descriptor" | "ciphertext" | "wrappedKey">;

const FORMAT = "relic.environment-share/1";

export class EnvironmentShareError extends Error {
  constructor(
    message: string,
    readonly code: JsonErrorCode = "failed",
  ) {
    super(message);
  }
}

export function sourcePath({ folder, key }: Location): string {
  return `${folder ?? ""}/${key}`;
}

function checkLocations(entries: Location[]): void {
  const seen = new Set<string>();
  if (entries.length === 0 || entries.length > 100) {
    throw new EnvironmentShareError("An environment share requires 1–100 keys.");
  }
  for (const entry of entries) {
    const path = sourcePath(entry).toUpperCase();
    if (
      !isSafeOutputKey(entry.key) ||
      (entry.folder !== null && (!entry.folder.trim() || /[/\p{Cc}\p{Cf}]/u.test(entry.folder))) ||
      seen.has(path)
    ) {
      throw new EnvironmentShareError("Unsafe or ambiguous environment share selection.");
    }
    seen.add(path);
  }
}

function comparePlain(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareLocations(a: Location, b: Location): number {
  if (a.folder === null || b.folder === null) {
    if (a.folder !== b.folder) return a.folder === null ? -1 : 1;
    return comparePlain(a.key, b.key);
  }
  return comparePlain(a.folder, b.folder) || comparePlain(a.key, b.key);
}

/**
 * What the person approves in Relic Desktop. `--review` prints it and `--desktop` asks for it, so
 * both must use this function. Every field is named here, because the review also holds
 * ciphertext and wrapped keys.
 */
export function environmentShareAction(
  { descriptor, projectName, entries }: EnvironmentReview,
  shareId: string | null,
): ConsentAction {
  return {
    kind: shareId === null ? "env.share" : "env.refresh",
    shareId,
    projectId: descriptor.projectId,
    projectName,
    environmentId: descriptor.environmentId,
    environment: descriptor.environment,
    ownerId: descriptor.ownerId,
    ownerEmail: descriptor.ownerEmail,
    recipientId: descriptor.recipientId,
    recipientEmail: descriptor.recipientEmail,
    recipientFingerprint: descriptor.recipientFingerprint,
    revision: descriptor.revision,
    sourceDigest: descriptor.sourceDigest,
    entries: entries.map(({ folder, key }) => ({ folder, key })).sort(compareLocations),
  };
}

/** The checks of a review that come before any question. */
export async function checkPublicationReview(
  { descriptor, recipientPublicKey, entries }: EnvironmentReview,
  ownerId: string,
): Promise<void> {
  if (
    descriptor.ownerId !== ownerId ||
    descriptor.recipientId === ownerId ||
    !descriptor.recipientEmail ||
    (await fingerprintPublicKey(recipientPublicKey)) !== descriptor.recipientFingerprint
  ) {
    throw new EnvironmentShareError("The environment recipient or owner could not be verified.");
  }
  checkLocations(entries);
}

/** Confirm the precise destination and source names before unlocking any project values. */
export async function preparePublication(
  review: EnvironmentReview,
  ownerId: string,
  confirm: (review: EnvironmentReview) => Promise<boolean>,
  unlock: () => Promise<CryptoKey>,
): Promise<Envelope> {
  const { descriptor, recipientPublicKey, entries } = review;
  await checkPublicationReview(review, ownerId);
  if (!(await confirm(review))) throw new EnvironmentShareError("Cancelled. Nothing was shared.");

  const projectKey = await unwrapAESKeyWithRSA(review.encryptedProjectKey, await unlock());
  const values: Record<string, string> = {};
  for (const entry of entries) {
    values[sourcePath(entry)] = await decryptSecret(projectKey, entry.encryptedValue, {
      key: entry.key,
      environmentId: descriptor.environmentId,
      folderId: entry.folderId,
    });
  }
  // This is a new data key for one publication, never a rewrap of the project key.
  const { projectKey: snapshotKey, encryptedProjectKey: wrappedKey } =
    await createProjectKey(recipientPublicKey);
  const ciphertext = await encryptWithAES(
    snapshotKey,
    JSON.stringify({ format: FORMAT, descriptor, values }),
  );
  if (ciphertext.length > 262_144) {
    throw new EnvironmentShareError(
      "Encrypted environment exceeds 256 KiB. Share selected keys with `relic access`.",
    );
  }
  return { descriptor, wrappedKey, ciphertext };
}

function matchesDescriptor(stored: unknown, expected: Descriptor): boolean {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return false;
  const keys = Object.keys(expected) as Array<keyof Descriptor>;
  return (
    keys.length === Object.keys(stored).length &&
    keys.every(
      (field) => Object.hasOwn(stored, field) && Reflect.get(stored, field) === expected[field],
    )
  );
}

export async function openPublication(
  delivery: EnvironmentDelivery,
  recipient: Identity,
  unlock: () => Promise<CryptoKey>,
  selection: { folder?: string; profile?: ResolvedProfile } = {},
): Promise<Record<string, string>> {
  const { entries, descriptor } = delivery;
  const { profile, folder } = selection;
  if (
    descriptor.recipientId !== recipient.id ||
    descriptor.recipientFingerprint !== (await fingerprintPublicKey(recipient.publicKey))
  ) {
    throw new EnvironmentShareError("This publication does not match your current account key.");
  }
  if (
    profile &&
    (folder !== undefined ||
      profile.environment.toLowerCase() !== descriptor.environment.toLowerCase())
  ) {
    throw new EnvironmentShareError("Select one profile for this environment or one folder.");
  }
  if (folder !== undefined && !folder.trim())
    throw new EnvironmentShareError("Choose a non-empty folder name.");
  checkLocations(entries);

  const groups = new Map<string, Map<string, string>>();
  try {
    const key = await unwrapAESKeyWithRSA(delivery.wrappedKey, await unlock());
    const raw: unknown = JSON.parse(await decryptWithAES(key, delivery.ciphertext));
    if (
      !raw ||
      typeof raw !== "object" ||
      !("format" in raw) ||
      raw.format !== FORMAT ||
      !("descriptor" in raw) ||
      !matchesDescriptor(raw.descriptor, descriptor) ||
      !("values" in raw) ||
      !raw.values ||
      typeof raw.values !== "object" ||
      Array.isArray(raw.values) ||
      Object.keys(raw.values).length !== entries.length
    )
      throw new Error();

    for (const entry of entries) {
      const path = sourcePath(entry);
      const value: unknown = Reflect.get(raw.values, path);
      if (!Object.hasOwn(raw.values, path) || typeof value !== "string" || value.includes("\0")) {
        throw new Error();
      }
      const name = entry.folder?.toLowerCase() ?? "";
      const group = groups.get(name) ?? new Map<string, string>();
      group.set(entry.key, value);
      groups.set(name, group);
    }
  } catch {
    // Parser and crypto failures must never carry decrypted data into logs or diagnostics.
    throw new EnvironmentShareError("Cannot open this share. Check your key or request a refresh.");
  }

  const select = (name?: string) => {
    const group = groups.get(name?.toLowerCase() ?? "");
    if (!group)
      throw new EnvironmentShareError("No shared keys at this location. Check the folder name.");
    return group;
  };
  return profile
    ? projectProfile(profile, async (name) => select(name))
    : Object.fromEntries(select(folder));
}
