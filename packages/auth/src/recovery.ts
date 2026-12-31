/**
 * The recovery code of an account, and a new master password without the old one. The CLI and the
 * terminal UI share this. The calls to Relic are injected, so nothing here knows a client.
 */
import {
  CryptoError,
  decryptPrivateKeyWithPassword,
  encryptPrivateKeyWithPassword,
  generateSalt,
} from "@repo/crypto";
import {
  generateRecoveryCode,
  isKeyPair,
  normalizeRecoveryCode,
  UnlockError,
  type UnlockMethodKind,
  unwrapWithRecoveryCode,
  type WrappedPrivateKey,
  wrapWithRecoveryCode,
} from "@repo/crypto/unlock";
import {
  clearPassword,
  getStoredPassword,
  isKeychainAvailable,
  type PasswordAccount,
  savePassword,
  validatePassword,
} from "./password";
import { getStoredPrivateKey, savePrivateKey } from "./privateKey";
import { type CachedUserKeys, cacheUserKeys, getUserKeyCacheDb } from "./userKeyCache";

export type RecoveryErrorCode =
  /** The account has no encryption keys yet. */
  | "no_keys"
  /** The code has a typing mistake: it can't be any recovery code. */
  | "recovery_code_invalid"
  /** A well-formed code that is not the current one of this account. */
  | "recovery_code_wrong"
  /** The account has no recovery code. After a key rotation it has none either. */
  | "no_recovery_code"
  /** The private key is not the one of the account: its keys were rotated meanwhile. */
  | "account_changed"
  /** The new master password does not meet the requirements. */
  | "weak_password"
  /** The code stands in for a master password, so it can't be removed. */
  | "code_is_password"
  /** The account data can't be read. */
  | "damaged";

/** The message is for people. It never holds a code, a password or a key. */
export class RecoveryError extends Error {
  constructor(
    message: string,
    readonly code: RecoveryErrorCode,
  ) {
    super(message);
    this.name = "RecoveryError";
  }
}

/** The account as `api.user.getCurrentUser` has it. */
export interface RecoveryAccount {
  id: string;
  email?: string;
  publicKey?: string | null;
  encryptedPrivateKey?: string | null;
  salt?: string | null;
}

/** The same account once it is known to have keys. */
export interface AccountWithKeys extends RecoveryAccount {
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
}

/** One entry of `api.unlockMethod.list`. */
export interface AccountCopy extends WrappedPrivateKey {
  id: string;
  kind: UnlockMethodKind;
  createdAt: number;
}

/** The calls to Relic. Each one throws what the client throws. */
export interface RecoveryBackend {
  /** Always from the server, never from a cache. */
  getAccount(): Promise<RecoveryAccount>;
  /** `api.unlockMethod.list` */
  listCopies(): Promise<AccountCopy[]>;
  /** `api.unlockMethod.saveRecoveryCode` */
  saveRecoveryCode(copy: WrappedPrivateKey): Promise<{ replaced: boolean }>;
  /** `api.unlockMethod.remove` */
  removeCopy(id: string): Promise<unknown>;
  /** `api.userKey.updatePassword` */
  updatePassword(args: {
    newEncryptedPrivateKey: string;
    newSalt: string;
    resetWith: "recovery_code" | "device";
    /** Of the private key inside. The server refuses it when the account has other keys by now. */
    publicKey: string;
  }): Promise<unknown>;
}

const noCodeError = () =>
  new RecoveryError("This account has no recovery code.", "no_recovery_code");

export function requireKeys(account: RecoveryAccount): AccountWithKeys {
  const { publicKey, encryptedPrivateKey, salt } = account;
  if (!publicKey || !encryptedPrivateKey || !salt) {
    throw new RecoveryError("This account has no encryption keys yet.", "no_keys");
  }
  return { ...account, publicKey, encryptedPrivateKey, salt };
}

export interface RecoveryCopies {
  /** Null too when the only copy is for keys that the account no longer has. */
  recoveryCode: AccountCopy | null;
  passkeys: number;
}

/** What can open the current keys besides the master password. */
export async function loadRecoveryCopies(
  backend: Pick<RecoveryBackend, "listCopies">,
  publicKey: string,
): Promise<RecoveryCopies> {
  const current = (await backend.listCopies()).filter((copy) => copy.publicKey === publicKey);
  return {
    recoveryCode: current.find((copy) => copy.kind === "recovery_code") ?? null,
    passkeys: current.filter((copy) => copy.kind === "passkey").length,
  };
}

/**
 * Whether the person never chose a master password: the website then uses the recovery code as the
 * password too, with one salt for both copies. As soon as either is made again, the salts differ.
 */
export function passwordIsRecoveryCode(
  account: Pick<AccountWithKeys, "salt">,
  { recoveryCode }: Pick<RecoveryCopies, "recoveryCode">,
): boolean {
  return recoveryCode?.salt === account.salt;
}

export interface DeviceKeyOptions {
  getStoredPrivateKey?: (publicKey: string) => Promise<CryptoKey | null>;
  getStoredPassword?: () => Promise<string | null>;
}

/**
 * The private key, from what this device has saved: the key itself or the master password. Null
 * when it has neither, or only those of older keys or an older password. Never asks anybody.
 */
export async function openWithThisDevice(
  account: AccountWithKeys,
  {
    getStoredPrivateKey: readKey = getStoredPrivateKey,
    getStoredPassword: readPassword = getStoredPassword,
  }: DeviceKeyOptions = {},
): Promise<CryptoKey | null> {
  const stored = await readKey(account.publicKey);
  if (stored) return stored;
  const password = await readPassword();
  if (!password) return null;
  try {
    return await decryptPrivateKeyWithPassword(account.encryptedPrivateKey, password, account.salt);
  } catch (err) {
    if (err instanceof CryptoError && err.code === "DECRYPTION_FAILED") return null;
    throw new RecoveryError("Could not read the keys of this account.", "damaged");
  }
}

/** A new code that does not work yet: `activateRecoveryCode` makes it the one of the account. */
export interface PreparedRecoveryCode {
  /** Show it once. Never log, store or send it. */
  code: string;
  copy: WrappedPrivateKey;
  privateKey: CryptoKey;
}

/** Makes a code on this device. The account does not change, so the older code keeps working. */
export async function prepareRecoveryCode(
  privateKey: CryptoKey,
  publicKey: string,
): Promise<PreparedRecoveryCode> {
  const code = await generateRecoveryCode();
  return { code, copy: await wrapWithRecoveryCode(privateKey, publicKey, code), privateKey };
}

/**
 * Makes the prepared code the one of the account. An older code stops working now, so call it
 * after the person has shown that the new one is written down.
 *
 * An answer that gets lost on the way says nothing about whether the code was saved, so the list
 * is asked before an error is passed on. `RecoveryCodeUnconfirmedError` means that the list was
 * out of reach too: either code may be the current one.
 *
 * In an account without a master password the older code is the password as well, so that is
 * replaced first. Repeating the call with the same code is safe.
 */
export async function activateRecoveryCode(
  backend: Omit<RecoveryBackend, "removeCopy">,
  { code, copy, privateKey }: PreparedRecoveryCode,
  options: RememberReplacedPasswordOptions = {},
): Promise<{ replaced: boolean | null }> {
  const account = requireKeys(await backend.getAccount());
  const copies = await loadRecoveryCopies(backend, account.publicKey);
  const isPassword = passwordIsRecoveryCode(account, copies);
  if (isPassword) {
    await replaceCodeAsPassword(backend, account, { code, copy, privateKey }, options);
  }
  try {
    return { replaced: (await backend.saveRecoveryCode(copy)).replaced };
  } catch (err) {
    let copies: AccountCopy[];
    try {
      copies = await backend.listCopies();
    } catch {
      throw new RecoveryCodeUnconfirmedError(err);
    }
    if (copies.some((other) => other.wrappedPrivateKey === copy.wrappedPrivateKey)) {
      return { replaced: null };
    }
    // The new code is the password by now, so it would be wrong to say that nothing changed.
    if (isPassword) throw new RecoveryCodeUnconfirmedError(err);
    throw err;
  }
}

export interface RememberReplacedPasswordOptions {
  savePrivateKey?: typeof savePrivateKey;
  clearPassword?: () => Promise<void>;
  cacheKeys?: (keys: CachedUserKeys) => Promise<void>;
}

async function replaceCodeAsPassword(
  backend: Pick<RecoveryBackend, "updatePassword" | "getAccount">,
  account: AccountWithKeys,
  { code, copy, privateKey }: PreparedRecoveryCode,
  {
    savePrivateKey: saveKey = savePrivateKey,
    clearPassword: clear = clearPassword,
    cacheKeys = async (keys) => cacheUserKeys(await getUserKeyCacheDb(), keys),
  }: RememberReplacedPasswordOptions,
): Promise<void> {
  const encryptedPrivateKey = await encryptPrivateKeyWithPassword(privateKey, code, copy.salt);
  try {
    await backend.updatePassword({
      newEncryptedPrivateKey: encryptedPrivateKey,
      newSalt: copy.salt,
      resetWith: "device",
      publicKey: account.publicKey,
    });
  } catch (err) {
    const current = await backend.getAccount().catch(() => null);
    if (!current) throw new RecoveryCodeUnconfirmedError(err);
    if (current.encryptedPrivateKey !== encryptedPrivateKey) throw err;
  }
  // This device may have the older code saved as the password. The key itself stays valid.
  await saveKey(privateKey, { userId: account.id, publicKey: account.publicKey });
  await clear().catch(() => {});
  await cacheKeys({
    encryptedPrivateKey,
    salt: copy.salt,
    publicKey: account.publicKey,
    keysUpdatedAt: Date.now(),
  }).catch(() => {
    // A cache miss only costs one extra fetch.
  });
}

/** Nobody knows whether the new code was saved. Keep both codes until a check has said which works. */
export class RecoveryCodeUnconfirmedError extends Error {
  constructor(cause: unknown) {
    super("Relic can't be reached, so it is not known whether the new recovery code works.", {
      cause,
    });
    this.name = "RecoveryCodeUnconfirmedError";
  }
}

function toRecoveryError(err: unknown): unknown {
  if (!(err instanceof UnlockError)) return err;
  return err.code === "INVALID_CODE"
    ? new RecoveryError(
        "This isn't a recovery code. Check it for a typing mistake.",
        "recovery_code_invalid",
      )
    : new RecoveryError(
        "This is not the current recovery code of this account.",
        "recovery_code_wrong",
      );
}

/** Finds a typing mistake without asking the server. Returns the one spelling of the code. */
export async function parseRecoveryCode(input: string): Promise<string> {
  try {
    return await normalizeRecoveryCode(input);
  } catch (err) {
    throw toRecoveryError(err);
  }
}

/**
 * Opens the private key with the code as the person typed it. The code is not used up, so this is
 * the check of a code too. A mistyped code is refused before anything is asked of the server.
 */
export async function openWithRecoveryCode(
  backend: Pick<RecoveryBackend, "getAccount" | "listCopies">,
  input: string,
): Promise<{ account: AccountWithKeys; privateKey: CryptoKey }> {
  const code = await parseRecoveryCode(input);
  const account = requireKeys(await backend.getAccount());
  const { recoveryCode } = await loadRecoveryCopies(backend, account.publicKey);
  if (!recoveryCode) throw noCodeError();
  try {
    return {
      account,
      privateKey: await unwrapWithRecoveryCode(recoveryCode, account.publicKey, code),
    };
  } catch (err) {
    throw toRecoveryError(err);
  }
}

/** Throws `code_is_password` where removing the code would leave it working as the password. */
export function assertRemovableCode(account: AccountWithKeys, copies: RecoveryCopies): void {
  if (!passwordIsRecoveryCode(account, copies)) return;
  throw new RecoveryError(
    "This account has no master password, so the recovery code is needed. Set a master password with `relic password reset`, then remove the code.",
    "code_is_password",
  );
}

/**
 * Removes the code of the account. Call `assertRemovableCode` first. `expected` is the copy that
 * the person agreed to remove: a newer one, made meanwhile on another device, stays.
 */
export async function removeRecoveryCode(
  backend: Pick<RecoveryBackend, "removeCopy">,
  expected: Pick<AccountCopy, "id">,
): Promise<void> {
  await backend.removeCopy(expected.id);
}

/** Throws `weak_password` with every missing requirement. */
export function assertNewPassword(password: string): void {
  const { isValid, errors } = validatePassword(password);
  if (isValid) return;
  throw new RecoveryError(
    `New password does not meet requirements: ${errors.join(", ")}`,
    "weak_password",
  );
}

export interface PasswordReset {
  /** The account that `privateKey` was opened for. */
  account: AccountWithKeys;
  privateKey: CryptoKey;
  newPassword: string;
  resetWith: "recovery_code" | "device";
}

/**
 * Sets a new master password without the old one. The keys, the recovery code and the passkeys
 * stay the same. Nothing is saved on this device yet: see `rememberNewPassword`.
 */
export async function resetMasterPassword(
  backend: Pick<RecoveryBackend, "getAccount" | "updatePassword">,
  { account, privateKey, newPassword, resetWith }: PasswordReset,
): Promise<AccountWithKeys> {
  assertNewPassword(newPassword);
  if (!(await isKeyPair(privateKey, account.publicKey))) {
    throw new RecoveryError(
      "The encryption keys of this account changed. Nothing was saved. Start again.",
      "account_changed",
    );
  }
  const newSalt = generateSalt();
  const newEncryptedPrivateKey = await encryptPrivateKeyWithPassword(
    privateKey,
    newPassword,
    newSalt,
  );
  try {
    await backend.updatePassword({
      newEncryptedPrivateKey,
      newSalt,
      resetWith,
      // Without it, a rotation meanwhile would leave the old key beside the new public key.
      publicKey: account.publicKey,
    });
  } catch (err) {
    // The answer can get lost after the password was set. Then the old one is gone already.
    const current = await backend.getAccount().catch(() => null);
    if (current?.encryptedPrivateKey !== newEncryptedPrivateKey) throw err;
  }
  return { ...account, encryptedPrivateKey: newEncryptedPrivateKey, salt: newSalt };
}

export interface RememberPasswordOptions {
  cacheKeys?: (keys: CachedUserKeys) => Promise<void>;
  /** False when the keychain did not take it. */
  savePassword?: (password: string, account?: PasswordAccount) => Promise<boolean | void>;
  isKeychainAvailable?: () => Promise<boolean>;
  clearPassword?: () => Promise<void>;
  now?: () => number;
}

/**
 * Updates the key cache and saves the new password on this device.
 *
 * - `saved`: it is in the keychain.
 * - `no_keychain`: this device has none, so only this process knows it.
 * - `refused`: the keychain is there and did not take it. The old password was dropped from it.
 */
export async function rememberNewPassword(
  account: AccountWithKeys,
  password: string,
  {
    cacheKeys = async (keys) => cacheUserKeys(await getUserKeyCacheDb(), keys),
    savePassword: save = savePassword,
    isKeychainAvailable: hasKeychain = isKeychainAvailable,
    clearPassword: clear = clearPassword,
    now = Date.now,
  }: RememberPasswordOptions = {},
): Promise<"saved" | "no_keychain" | "refused"> {
  await cacheKeys({
    encryptedPrivateKey: account.encryptedPrivateKey,
    salt: account.salt,
    publicKey: account.publicKey,
    keysUpdatedAt: now(),
  }).catch(() => {
    // The server has the new keys; a local cache miss only costs one extra fetch.
  });
  try {
    if ((await save(password, { userId: account.id, email: account.email })) !== false) {
      return "saved";
    }
    if (!(await hasKeychain())) return "no_keychain";
  } catch {
    // An error of the storage could carry the password, so it is dropped.
  }
  // A keychain that keeps the old password would answer with it from now on.
  await clear().catch(() => {});
  return "refused";
}

/** The groups of a code between its dashes. */
export function recoveryCodeGroups(code: string): string[] {
  return code.split("-");
}

/** Two different positions in ascending order, from 0, for the person to type back. */
export function pickGroupsToConfirm(code: string): [number, number] {
  const count = recoveryCodeGroups(code).length;
  const [a, b] = crypto.getRandomValues(new Uint32Array(2)) as unknown as [number, number];
  const first = a % count;
  const second = (first + 1 + (b % (count - 1))) % count;
  return first < second ? [first, second] : [second, first];
}

/** Whether the person typed this group. Reads it as leniently as a whole code. */
export function matchesRecoveryCodeGroup(input: string, code: string, index: number): boolean {
  const typed = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return typed !== "" && typed === recoveryCodeGroups(code)[index];
}
