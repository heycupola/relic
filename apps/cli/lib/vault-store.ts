import { getPasswordFromStorage } from "@repo/auth";
import { api } from "@repo/backend";
import {
  createProjectKey,
  decryptPrivateKeyWithPassword,
  decryptWithAES,
  encryptWithAES,
  unwrapAESKeyWithRSA,
} from "@repo/crypto";
import type { FunctionReturnType } from "convex/server";
import { getApi } from "./api";
import { NO_KEYS_MESSAGE, NO_PASSWORD_MESSAGE } from "./cli";
import {
  parseVaultInput,
  parseVaultLink,
  sameLinkDestination,
  type VaultInput,
  VaultItemNotFoundError,
  type VaultLink,
  VaultValidationError,
} from "./vault-model";

export interface VaultRecord extends VaultInput {
  id: string;
  revision: number;
  updatedAt: number;
  links: VaultLink[];
}

type Envelope = NonNullable<FunctionReturnType<typeof api.vault.get>>;
type Owner = { id: string; publicKey: string; privateKey: CryptoKey };
const FORMAT = "relic.vault/1";
const MAX_LINKS = 128;

async function unlock(): Promise<Owner> {
  if (process.env.RELIC_SERVICE_TOKEN || process.env.RELIC_API_KEY) {
    throw new Error("The private vault requires your own login. Unset service and API tokens.");
  }
  const user = await getApi().getFullUser();
  if (!user.publicKey || !user.encryptedPrivateKey || !user.salt) throw new Error(NO_KEYS_MESSAGE);
  const password = await getPasswordFromStorage();
  if (!password) throw new Error(NO_PASSWORD_MESSAGE);
  const privateKey = await decryptPrivateKeyWithPassword(
    user.encryptedPrivateKey,
    password,
    user.salt,
  );
  return { id: user.id, publicKey: user.publicKey, privateKey };
}

function validateLinks(input: unknown, item: VaultInput): VaultLink[] {
  if (!Array.isArray(input) || input.length > MAX_LINKS) {
    throw new VaultValidationError(`A vault item can have at most ${MAX_LINKS} links.`);
  }
  const links: VaultLink[] = [];
  for (const raw of input) {
    const link = parseVaultLink(raw);
    if (!Object.hasOwn(item.fields, link.field)) {
      throw new VaultValidationError("A linked field is missing from the vault item.");
    }
    if (links.some((existing) => sameLinkDestination(existing, link))) {
      throw new VaultValidationError("A destination can only be linked once.");
    }
    links.push(link);
  }
  return links;
}

/** The server can index an opaque reference but never needs a title, type, field or link. */
export async function sealVaultItem(owner: Owner, record: VaultRecord) {
  const { id: ref, revision: expectedRevision, kind, name, fields } = record;
  const item = parseVaultInput({ kind, name, fields });
  const links = validateLinks(record.links, item);
  const payload = JSON.stringify({
    format: FORMAT,
    ownerId: owner.id,
    ref,
    revision: expectedRevision + 1,
    item,
    links,
  });

  // A fresh data key per write, wrapped only for this user. Verify the public key
  // belongs to the unlocked private key before uploading anything to it.
  const { encryptedProjectKey: wrappedKey } = await createProjectKey(owner.publicKey);
  const key = await unwrapAESKeyWithRSA(wrappedKey, owner.privateKey);
  const ciphertext = await encryptWithAES(key, payload);
  if (ciphertext.length > 262_144) {
    throw new VaultValidationError("This item and its links exceed the encrypted size limit.");
  }
  return {
    ref,
    expectedRevision,
    ownerId: owner.id,
    publicKey: owner.publicKey,
    wrappedKey,
    ciphertext,
  };
}

export async function openVaultItem(owner: Owner, row: Envelope): Promise<VaultRecord> {
  try {
    const key = await unwrapAESKeyWithRSA(row.wrappedKey, owner.privateKey);
    const value: unknown = JSON.parse(await decryptWithAES(key, row.ciphertext));
    if (
      typeof value !== "object" ||
      !value ||
      !("format" in value) ||
      value.format !== FORMAT ||
      !("ownerId" in value) ||
      value.ownerId !== owner.id ||
      !("ref" in value) ||
      value.ref !== row.ref ||
      !("revision" in value) ||
      value.revision !== row.revision ||
      !("item" in value) ||
      !("links" in value)
    ) {
      throw new Error("Unexpected vault envelope");
    }
    const item = parseVaultInput(value.item);
    const links = validateLinks(value.links, item);
    return { ...item, links, id: row.ref, revision: row.revision, updatedAt: row.updatedAt };
  } catch {
    // A parsing exception may include decrypted text. Never surface it to the terminal or logs.
    throw new Error("Could not open a vault item. Check your key and reload the vault.");
  }
}

export async function listVaultItems(): Promise<VaultRecord[]> {
  const owner = await unlock();
  const items: VaultRecord[] = [];
  const cursors = new Set<string>();
  const refs = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: FunctionReturnType<typeof api.vault.list> = await getApi().withClient((client) =>
      client.query(api.vault.list, { cursor }),
    );
    for (const row of page.items) {
      if (refs.has(row.ref)) throw new Error("Duplicate item in vault. Reload and try again.");
      refs.add(row.ref);
      items.push(await openVaultItem(owner, row));
    }
    cursor = page.cursor;
    if (cursor !== null) {
      if (cursors.has(cursor)) throw new Error("Vault page repeated. Reload and try again.");
      cursors.add(cursor);
    }
  } while (cursor !== null);
  return items;
}

export async function getVaultItem(id: string): Promise<VaultRecord> {
  const owner = await unlock();
  const row = await getApi().withClient((client) => client.query(api.vault.get, { ref: id }));
  if (!row || row.ref !== id) throw new VaultItemNotFoundError();
  return openVaultItem(owner, row);
}

async function write(record: VaultRecord): Promise<VaultRecord> {
  const owner = await unlock();
  const envelope = await sealVaultItem(owner, record);
  const result = await getApi().withClient((client) => client.mutation(api.vault.put, envelope));
  if (result.revision !== record.revision + 1) throw new Error("Unexpected vault revision.");
  return { ...record, ...result };
}

export function createVaultItem(input: VaultInput): Promise<VaultRecord> {
  return write({
    ...parseVaultInput(input),
    id: crypto.randomUUID(),
    revision: 0,
    updatedAt: 0,
    links: [],
  });
}

export async function updateVaultItem(record: VaultRecord): Promise<VaultRecord> {
  if (record.revision < 1) throw new Error("Cannot update an unsaved vault item.");
  return write(record);
}

export async function removeVaultItem(record: VaultRecord): Promise<void> {
  await getApi().withClient((client) =>
    client.mutation(api.vault.remove, { ref: record.id, expectedRevision: record.revision }),
  );
}
