import { existsSync, readFileSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import { PasswordPromptCancelledError } from "./errors";
import { removeLeftovers, replaceFile } from "./files";
import { CONFIG_DIR, KEYCHAIN_SERVICE } from "./paths";

const PASSWORD_FILE_NAME = "password";
const PASSWORD_METADATA_FILE_NAME = "password-meta.json";

const SECRETS_NAME = "master-password";

const ENV_PASSWORD_KEY = "RELIC_PASSWORD";

interface StoredPasswordMetadata {
  userId: string;
  email?: string;
  savedAt: number;
}

export interface PasswordAccount {
  userId: string;
  email?: string;
  encryptedPrivateKey?: string | null;
  salt?: string | null;
}

/** Where the password is saved. Every call may throw where the device has no keychain. */
export interface PasswordKeychain {
  get(): Promise<string | null>;
  set(password: string): Promise<void>;
  delete(): Promise<unknown>;
}

export interface PasswordStoreOptions {
  keychain?: PasswordKeychain;
  configDir?: string;
}

export interface PasswordPromptRequest {
  /** The file that an older version kept the password in, if it is still there. */
  legacyFile: string | null;
}

/** Asks a person for the master password. Null means that they cancelled. */
export type PasswordPrompt = (request: PasswordPromptRequest) => Promise<string | null>;

interface KeychainRead {
  /** False when the read threw: no keychain on this device, or no access to it. */
  available: boolean;
  password: string | null;
}

const systemKeychain: PasswordKeychain = {
  async get() {
    const { secrets } = await import("bun");
    return secrets.get({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME });
  },
  async set(password) {
    const { secrets } = await import("bun");
    await secrets.set({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME, value: password });
  },
  async delete() {
    const { secrets } = await import("bun");
    return secrets.delete({ service: KEYCHAIN_SERVICE, name: SECRETS_NAME });
  },
};

function readPasswordMetadata(file: string): StoredPasswordMetadata | null {
  try {
    if (!existsSync(file)) {
      return null;
    }

    const raw = JSON.parse(readFileSync(file, "utf-8"));
    if (typeof raw.userId !== "string" || raw.userId.length === 0) {
      return null;
    }

    return {
      userId: raw.userId,
      email: typeof raw.email === "string" ? raw.email : undefined,
      savedAt: typeof raw.savedAt === "number" ? raw.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

async function writePasswordMetadata(file: string, account: PasswordAccount): Promise<void> {
  if (!account.userId) {
    return;
  }

  // A command that reads half of this file can't tell that the stored password is this account's.
  await replaceFile(
    file,
    JSON.stringify(
      {
        userId: account.userId,
        email: account.email,
        savedAt: Date.now(),
      },
      null,
      2,
    ),
  );
}

async function clearPasswordMetadata(file: string): Promise<void> {
  try {
    await rm(file, { force: true });
  } catch {
    void 0;
  }
  await removeLeftovers(file);
}

async function ensureConfigDir(directory: string): Promise<void> {
  const { mkdir, chmod } = await import("node:fs/promises");
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      await chmod(directory, 0o700);
    }
  } catch {
    void 0;
  }
}

function readEnvPassword(): string | null {
  return process.env[ENV_PASSWORD_KEY] || null;
}

export function isPasswordFromEnv(): boolean {
  return readEnvPassword() !== null;
}

/**
 * The master password of this process: in the keychain where the device has one, and otherwise
 * only in memory. It is never written to a file.
 */
export function createPasswordStore({
  keychain = systemKeychain,
  configDir = CONFIG_DIR,
}: PasswordStoreOptions = {}) {
  const metadataFile = resolve(configDir, PASSWORD_METADATA_FILE_NAME);
  /** Older versions kept the password here, in plain text, where the keychain failed. */
  const legacyFile = resolve(configDir, PASSWORD_FILE_NAME);

  let held: string | null = null;
  let isTyped = false;
  /** What the keychain is known to hold, so the same password isn't written to it again. */
  let inKeychain: string | null = null;
  let keychainRead: Promise<KeychainRead> | null = null;
  let prompt: PasswordPrompt | null = null;
  let answer: Promise<string> | null = null;

  async function readLegacyFile(): Promise<string | null> {
    // No `exists()` first, for the reason given in `loadSession`. A missing file throws.
    return (await readFile(legacyFile, "utf-8").catch(() => null)) || null;
  }

  async function deleteLegacyFile(): Promise<void> {
    await rm(legacyFile, { force: true }).catch(() => {});
  }

  async function moveLegacyFile(): Promise<string | null> {
    const password = await readLegacyFile();
    if (password === null) return null;
    try {
      await keychain.set(password);
    } catch {
      return null;
    }
    await deleteLegacyFile();
    return password;
  }

  async function readKeychain(): Promise<KeychainRead> {
    let password: string | null;
    try {
      password = await keychain.get();
    } catch {
      return { available: false, password: null };
    }
    if (!password) return { available: true, password: await moveLegacyFile() };
    // A copy of what the keychain holds has no use in a file.
    if ((await readLegacyFile()) === password) await deleteLegacyFile();
    return { available: true, password };
  }

  // Each keychain read can trigger an OS access prompt, so there is one for the whole process.
  function readKeychainOnce(): Promise<KeychainRead> {
    if (keychainRead) return keychainRead;
    const read = readKeychain().then((result) => {
      // A save or a clear that came in between knows better.
      if (keychainRead === read && held === null && result.password !== null) {
        held = result.password;
        inKeychain = result.password;
      }
      return result;
    });
    keychainRead = read;
    return read;
  }

  async function ask(askPerson: PasswordPrompt): Promise<string> {
    const password = await askPerson({ legacyFile: existsSync(legacyFile) ? legacyFile : null });
    if (!password) throw new PasswordPromptCancelledError();
    held = password;
    isTyped = true;
    // Any other content may be the only copy of a password that the person no longer remembers,
    // so the file goes only when what it holds has just been typed, and never on a mere read.
    if ((await readLegacyFile()) === password) await deleteLegacyFile();
    return password;
  }

  /** The password that is at hand. Never asks for it. */
  async function getStoredPassword(): Promise<string | null> {
    const known = readEnvPassword() ?? held;
    if (known !== null) return known;
    const { password } = await readKeychainOnce();
    return held ?? password;
  }

  /** The password that is at hand, or the one typed at the prompt where there is no keychain. */
  async function getPasswordFromStorage(): Promise<string | null> {
    const stored = await getStoredPassword();
    if (stored !== null || !prompt || (await isKeychainAvailable())) return stored;
    answer ??= ask(prompt);
    return answer;
  }

  /** Registers how to ask for the password where there is no keychain. Null asks nobody. */
  function setPasswordPrompt(next: PasswordPrompt | null): void {
    prompt = next;
  }

  async function isKeychainAvailable(): Promise<boolean> {
    return (await readKeychainOnce()).available;
  }

  /** Whether the password of this process was typed at the prompt. */
  function wasPasswordTyped(): boolean {
    return isTyped && !isPasswordFromEnv();
  }

  async function hasPassword(): Promise<boolean> {
    return (await getStoredPassword()) !== null;
  }

  async function hasPasswordForAccount(account: PasswordAccount): Promise<boolean> {
    const password = await getStoredPassword();
    if (!password) {
      return false;
    }

    const metadata = readPasswordMetadata(metadataFile);
    const canVerifyAgainstKeys = !!account.encryptedPrivateKey && !!account.salt;

    if (metadata?.userId && metadata.userId !== account.userId) {
      return false;
    }

    if (!canVerifyAgainstKeys) {
      return metadata?.userId === account.userId;
    }

    const encryptedPrivateKey = account.encryptedPrivateKey;
    const salt = account.salt;
    if (!encryptedPrivateKey || !salt) {
      return false;
    }
    const isValid = await verifyPasswordWithExistingKeys(password, encryptedPrivateKey, salt);

    if (isValid && metadata?.userId !== account.userId) {
      await ensureConfigDir(configDir);
      await writePasswordMetadata(metadataFile, account);
    }

    return isValid;
  }

  async function writeKeychain(password: string): Promise<boolean> {
    if (inKeychain === password) return true;
    try {
      await keychain.set(password);
      inKeychain = password;
      return true;
    } catch {
      return false;
    }
  }

  /** Holds the password in this process. True when the keychain took it too. */
  async function savePassword(password: string, account?: PasswordAccount): Promise<boolean> {
    const isSaved = await writeKeychain(password);
    held = password;
    isTyped = false;
    // The person has just typed the password, so the file holds nothing that would be lost.
    await deleteLegacyFile();
    if (account) {
      await ensureConfigDir(configDir);
      await writePasswordMetadata(metadataFile, account);
    }
    return isSaved;
  }

  async function verifyPassword(password: string): Promise<boolean> {
    const stored = await getStoredPassword();
    return stored !== null && stored === password;
  }

  async function clearPassword(): Promise<void> {
    try {
      await keychain.delete();
    } catch {
      void 0;
    }
    await deleteLegacyFile();
    held = null;
    isTyped = false;
    inKeychain = null;
    keychainRead = null;
    answer = null;
    await clearPasswordMetadata(metadataFile);
  }

  return {
    clearPassword,
    getPasswordFilePath: () => legacyFile,
    getPasswordFromStorage,
    getStoredPassword,
    hasPassword,
    hasPasswordForAccount,
    isKeychainAvailable,
    savePassword,
    setPasswordPrompt,
    verifyPassword,
    wasPasswordTyped,
  };
}

export const {
  clearPassword,
  getPasswordFilePath,
  getPasswordFromStorage,
  getStoredPassword,
  hasPassword,
  hasPasswordForAccount,
  isKeychainAvailable,
  savePassword,
  setPasswordPrompt,
  verifyPassword,
  wasPasswordTyped,
} = createPasswordStore();

export interface PasswordValidationResult {
  isValid: boolean;
  errors: string[];
  strength: "weak" | "medium" | "strong";
  strengthScore: number;
}

export interface PasswordRequirement {
  id: string;
  label: string;
  met: boolean;
}

const MIN_PASSWORD_LENGTH = 8;

export function checkPasswordRequirements(password: string): PasswordRequirement[] {
  return [
    {
      id: "length",
      label: `At least ${MIN_PASSWORD_LENGTH} characters`,
      met: password.length >= MIN_PASSWORD_LENGTH,
    },
    { id: "uppercase", label: "One uppercase letter", met: /[A-Z]/.test(password) },
    { id: "lowercase", label: "One lowercase letter", met: /[a-z]/.test(password) },
    { id: "number", label: "One number", met: /[0-9]/.test(password) },
    {
      id: "special",
      label: "One special character (!@#$%^&*...)",
      met: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password),
    },
  ];
}

function calculateStrength(requirements: PasswordRequirement[]): {
  strength: "weak" | "medium" | "strong";
  score: number;
} {
  const metCount = requirements.filter((r) => r.met).length;
  if (metCount <= 2) return { strength: "weak", score: metCount };
  if (metCount <= 4) return { strength: "medium", score: metCount };
  return { strength: "strong", score: metCount };
}

export function validatePassword(password: string): PasswordValidationResult {
  const requirements = checkPasswordRequirements(password);
  const { strength, score } = calculateStrength(requirements);

  if (password.length === 0) {
    return { isValid: false, errors: ["Password is required"], strength, strengthScore: score };
  }

  const unmetRequirements = requirements.filter((r) => !r.met);
  const isValid = unmetRequirements.length === 0;
  const errors = unmetRequirements.map((r) => r.label);

  return { isValid, errors, strength, strengthScore: score };
}

export function getStrengthColor(strength: "weak" | "medium" | "strong"): string {
  switch (strength) {
    case "weak":
      return "#f7768e";
    case "medium":
      return "#e0af68";
    case "strong":
      return "#9ece6a";
  }
}

export async function verifyPasswordWithExistingKeys(
  newPassword: string,
  encryptedPrivateKey: string,
  salt: string,
): Promise<boolean> {
  try {
    await decryptPrivateKeyWithPassword(encryptedPrivateKey, newPassword, salt);
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("DECRYPTION_FAILED")) {
      return false;
    }
    return false;
  }
}

export { getConfigDir } from "./paths";
