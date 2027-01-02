/**
 * Other ways to open the private key of an account than its master password.
 *
 * Each way holds its own encrypted copy of the same private key, so one can be added or
 * removed without touching the others or any project key. The website uses this module as it
 * is, so it needs nothing but WebCrypto.
 */

const encoder = new TextEncoder();

const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const CONTEXT = "relic-unlock-v1";
const DEVICE_LINK_CONTEXT = "relic-device-link-v1";

/** Crockford base32: no I, L, O or U, so a code can be read aloud and written by hand. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_CODE_LENGTH = 32;
const RECOVERY_CHECKSUM_LENGTH = 2;
const DEVICE_CODE_LENGTH = 12;
/** Makes each guess at a key with the same code slow. Changing it breaks clients of other versions. */
const DEVICE_CODE_ITERATIONS = 600_000;
/** SPKI of an RSA-2048 key, in its one spelling: 294 bytes. */
const DEVICE_PUBLIC_KEY = /^[A-Za-z0-9+/]{392}$/;
const GROUP_LENGTH = 4;

export type UnlockMethodKind = "recovery_code" | "passkey";

export type UnlockErrorCode =
  /** The code has a typing mistake: it can't be any recovery code. */
  | "INVALID_CODE"
  /** The code or passkey is well-formed but does not open this copy. */
  | "WRONG_KEY"
  /** The copy opened to a private key that is not this account's. */
  | "KEY_MISMATCH";

export class UnlockError extends Error {
  constructor(
    public readonly code: UnlockErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "UnlockError";
  }
}

/** One encrypted copy of a private key, as the backend stores it. All strings are base64. */
export interface WrappedPrivateKey {
  /** The public key of the private key inside. After a key rotation it no longer matches. */
  publicKey: string;
  salt: string;
  wrappedPrivateKey: string;
}

/** The WebAuthn PRF input. Changing it makes every stored passkey copy unreadable. */
export const PASSKEY_PRF_INPUT: Uint8Array<ArrayBuffer> = encoder.encode("relic-vault-unlock-v1");

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** Joins fields so that no two different lists give the same bytes. */
function bind(...fields: string[]): Uint8Array<ArrayBuffer> {
  return concat(
    ...fields.flatMap((field) => {
      const bytes = encoder.encode(field);
      const length = new Uint8Array(4);
      new DataView(length.buffer).setUint32(0, bytes.length);
      return [length, bytes];
    }),
  );
}

function toBase32(bytes: Uint8Array, length: number): string {
  let result = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5 && result.length < length) {
      bits -= 5;
      result += ALPHABET[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  return result;
}

function group(code: string): string {
  return code.match(new RegExp(`.{${GROUP_LENGTH}}`, "g"))!.join("-");
}

/** Reads a code as a person types it: any case, any separators, and O, I and L for 0 and 1. */
function readCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

async function recoveryChecksum(body: string): Promise<string> {
  return toBase32(await sha256(bind("relic-recovery-code", body)), RECOVERY_CHECKSUM_LENGTH);
}

/** A new recovery code: 150 random bits and a checksum, such as `7K2M-…-9XQ4`. */
export async function generateRecoveryCode(): Promise<string> {
  const bodyLength = RECOVERY_CODE_LENGTH - RECOVERY_CHECKSUM_LENGTH;
  const random = crypto.getRandomValues(new Uint8Array(Math.ceil((bodyLength * 5) / 8)));
  const body = toBase32(random, bodyLength);
  return group(body + (await recoveryChecksum(body)));
}

/** The one spelling of a recovery code. Throws INVALID_CODE for a code with a mistake in it. */
export async function normalizeRecoveryCode(input: string): Promise<string> {
  const code = readCode(input);
  const body = code.slice(0, -RECOVERY_CHECKSUM_LENGTH);
  const isWellFormed =
    code.length === RECOVERY_CODE_LENGTH &&
    [...code].every((char) => ALPHABET.includes(char)) &&
    code.endsWith(await recoveryChecksum(body));
  if (!isWellFormed) {
    throw new UnlockError("INVALID_CODE", "This isn't a recovery code. Check it for a mistake.");
  }
  return group(code);
}

async function deriveWrappingKey(
  secret: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  kind: UnlockMethodKind,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: bind(CONTEXT, kind) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, data);
  return toBase64(concat(iv, new Uint8Array(sealed)));
}

async function open(
  key: CryptoKey,
  sealed: string,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
  try {
    const bytes = fromBase64(sealed);
    return await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, IV_LENGTH), additionalData },
      key,
      bytes.slice(IV_LENGTH),
    );
  } catch {
    throw new UnlockError("WRONG_KEY", "This does not open the encryption keys of the account.");
  }
}

async function exportPkcs8(privateKey: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
}

const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

/** Whether the private key belongs to the public key. */
export async function isKeyPair(privateKey: CryptoKey, publicKey: string): Promise<boolean> {
  try {
    const [own, other] = await Promise.all([
      crypto.subtle.exportKey("jwk", privateKey),
      crypto.subtle
        .importKey("spki", fromBase64(publicKey), RSA, true, ["encrypt"])
        .then((key) => crypto.subtle.exportKey("jwk", key)),
    ]);
    return !!own.n && own.n === other.n && own.e === other.e;
  } catch {
    return false;
  }
}

async function importMatchingKey(pkcs8: ArrayBuffer, publicKey: string): Promise<CryptoKey> {
  const privateKey = await crypto.subtle
    .importKey("pkcs8", pkcs8, RSA, true, ["decrypt", "unwrapKey"])
    .catch(() => null);
  if (!privateKey || !(await isKeyPair(privateKey, publicKey))) {
    throw new UnlockError("KEY_MISMATCH", "This opens other encryption keys than the account has.");
  }
  return privateKey;
}

/** A private key as text for the keychain of a device. Never send or store it anywhere else. */
export async function serializePrivateKey(privateKey: CryptoKey): Promise<string> {
  return toBase64(await exportPkcs8(privateKey));
}

/** Reads `serializePrivateKey`. Throws KEY_MISMATCH when the account has other keys by now. */
export async function parsePrivateKey(serialized: string, publicKey: string): Promise<CryptoKey> {
  let pkcs8: Uint8Array<ArrayBuffer>;
  try {
    pkcs8 = fromBase64(serialized);
  } catch {
    throw new UnlockError("KEY_MISMATCH", "The stored encryption key is damaged.");
  }
  return importMatchingKey(pkcs8.buffer, publicKey);
}

async function wrap(
  privateKey: CryptoKey,
  publicKey: string,
  kind: UnlockMethodKind,
  secret: Uint8Array<ArrayBuffer>,
): Promise<WrappedPrivateKey> {
  // A copy of another key would look like a backup until the day somebody needs it.
  if (!(await isKeyPair(privateKey, publicKey))) {
    throw new UnlockError("KEY_MISMATCH", "The private key is not the one of this account.");
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const key = await deriveWrappingKey(secret, salt, kind);
  return {
    publicKey,
    salt: toBase64(salt),
    wrappedPrivateKey: await seal(
      key,
      await exportPkcs8(privateKey),
      bind(CONTEXT, kind, publicKey),
    ),
  };
}

async function unwrap(
  wrapped: WrappedPrivateKey,
  publicKey: string,
  kind: UnlockMethodKind,
  secret: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const key = await deriveWrappingKey(secret, fromBase64(wrapped.salt), kind);
  const pkcs8 = await open(key, wrapped.wrappedPrivateKey, bind(CONTEXT, kind, publicKey));
  return importMatchingKey(pkcs8, publicKey);
}

export async function wrapWithRecoveryCode(
  privateKey: CryptoKey,
  publicKey: string,
  code: string,
): Promise<WrappedPrivateKey> {
  const secret = encoder.encode(await normalizeRecoveryCode(code));
  return wrap(privateKey, publicKey, "recovery_code", secret);
}

/** `publicKey` is the current one of the account, not the one that came with the copy. */
export async function unwrapWithRecoveryCode(
  wrapped: WrappedPrivateKey,
  publicKey: string,
  code: string,
): Promise<CryptoKey> {
  const secret = encoder.encode(await normalizeRecoveryCode(code));
  return unwrap(wrapped, publicKey, "recovery_code", secret);
}

/** `prfOutput` is the 32-byte WebAuthn PRF result for PASSKEY_PRF_INPUT. */
export async function wrapWithPasskey(
  privateKey: CryptoKey,
  publicKey: string,
  prfOutput: ArrayBuffer | Uint8Array,
): Promise<WrappedPrivateKey> {
  return wrap(privateKey, publicKey, "passkey", new Uint8Array(prfOutput));
}

export async function unwrapWithPasskey(
  wrapped: WrappedPrivateKey,
  publicKey: string,
  prfOutput: ArrayBuffer | Uint8Array,
): Promise<CryptoKey> {
  return unwrap(wrapped, publicKey, "passkey", new Uint8Array(prfOutput));
}

/** The one-time key pair of a device that asks another one for the private key. */
export interface DeviceLinkKeys {
  /** SPKI, base64. The backend passes it on. */
  publicKey: string;
  privateKey: CryptoKey;
  /** What the person types or compares on the other device. Never send it to the backend. */
  code: string;
}

/** Spaces in the base64 would give one key many codes, and so make a search for a code cheap. */
function assertDevicePublicKey(requestPublicKey: string): void {
  if (!DEVICE_PUBLIC_KEY.test(requestPublicKey)) {
    throw new UnlockError("KEY_MISMATCH", "The key of the device is not valid.");
  }
}

/**
 * The code of a request, computed from its public key, so a swapped key changes the code. It is
 * short enough to type, so a slow function and the account's key make up for its length: a server
 * can't search for a matching key in advance for everybody at once.
 */
export async function deviceLinkCode(
  requestPublicKey: string,
  accountPublicKey: string,
): Promise<string> {
  assertDevicePublicKey(requestPublicKey);
  const base = await crypto.subtle.importKey(
    "raw",
    encoder.encode(requestPublicKey),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: bind(DEVICE_LINK_CONTEXT, accountPublicKey),
      iterations: DEVICE_CODE_ITERATIONS,
    },
    base,
    256,
  );
  return group(toBase32(new Uint8Array(bits), DEVICE_CODE_LENGTH));
}

/** Whether what the person typed is the code of this request. */
export async function matchesDeviceLinkCode(
  input: string,
  requestPublicKey: string,
  accountPublicKey: string,
): Promise<boolean> {
  const typed = readCode(input);
  if (typed.length !== DEVICE_CODE_LENGTH || !DEVICE_PUBLIC_KEY.test(requestPublicKey))
    return false;
  return typed === readCode(await deviceLinkCode(requestPublicKey, accountPublicKey));
}

/** `accountPublicKey` is the current one of the account that the device is signed in to. */
export async function createDeviceLinkKeys(accountPublicKey: string): Promise<DeviceLinkKeys> {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    false,
    ["encrypt", "decrypt"],
  );
  const publicKey = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
  return {
    publicKey,
    privateKey: pair.privateKey,
    code: await deviceLinkCode(publicKey, accountPublicKey),
  };
}

/**
 * Encrypts the private key of the account for one waiting device. Call it only after
 * `matchesDeviceLinkCode` with what the person typed: the code is all that proves whose
 * request this is.
 */
export async function sealForDevice(
  privateKey: CryptoKey,
  accountPublicKey: string,
  requestPublicKey: string,
): Promise<string> {
  assertDevicePublicKey(requestPublicKey);
  if (!(await isKeyPair(privateKey, accountPublicKey))) {
    throw new UnlockError("KEY_MISMATCH", "The private key is not the one of this account.");
  }
  const recipient = await crypto.subtle.importKey(
    "spki",
    fromBase64(requestPublicKey),
    RSA,
    false,
    ["encrypt"],
  );
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const [wrappedKey, sealed] = await Promise.all([
    crypto.subtle.encrypt({ name: "RSA-OAEP" }, recipient, rawKey),
    seal(
      key,
      await exportPkcs8(privateKey),
      bind(DEVICE_LINK_CONTEXT, accountPublicKey, requestPublicKey),
    ),
  ]);
  return `${toBase64(new Uint8Array(wrappedKey))}.${sealed}`;
}

/** Opens what `sealForDevice` made. `accountPublicKey` is the current one of the account. */
export async function openFromDevice(
  sealed: string,
  accountPublicKey: string,
  request: Pick<DeviceLinkKeys, "publicKey" | "privateKey">,
): Promise<CryptoKey> {
  const [wrappedKey = "", ciphertext = ""] = sealed.split(".");
  let key: CryptoKey;
  try {
    const rawKey = await crypto.subtle.decrypt(
      { name: "RSA-OAEP" },
      request.privateKey,
      fromBase64(wrappedKey),
    );
    key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  } catch {
    throw new UnlockError("WRONG_KEY", "This answer was not made for this device.");
  }
  const pkcs8 = await open(
    key,
    ciphertext,
    bind(DEVICE_LINK_CONTEXT, accountPublicKey, request.publicKey),
  );
  return importMatchingKey(pkcs8, accountPublicKey);
}
