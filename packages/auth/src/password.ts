import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { decryptPrivateKeyWithPassword } from "@repo/crypto";
import { removeLeftovers, replaceFile } from "./files";
import { CONFIG_DIR, KEYCHAIN_SERVICE } from "./paths";
import { restrictToCurrentUser } from "./permissions";

const PASSWORD_FILE = resolve(CONFIG_DIR, "password");
const PASSWORD_METADATA_FILE = resolve(CONFIG_DIR, "password-meta.json");

const SECRETS_SERVICE = KEYCHAIN_SERVICE;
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

function readPasswordMetadata(): StoredPasswordMetadata | null {
  try {
    if (!existsSync(PASSWORD_METADATA_FILE)) {
      return null;
    }

    const raw = JSON.parse(readFileSync(PASSWORD_METADATA_FILE, "utf-8"));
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

async function writePasswordMetadata(account: PasswordAccount): Promise<void> {
  if (!account.userId) {
    return;
  }

  // A command that reads half of this file can't tell that the stored password is this account's.
  await replaceFile(
    PASSWORD_METADATA_FILE,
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

async function clearPasswordMetadata(): Promise<void> {
  try {
    await rm(PASSWORD_METADATA_FILE, { force: true });
  } catch {
    void 0;
  }
  await removeLeftovers(PASSWORD_METADATA_FILE);
}

async function ensureConfigDir(): Promise<void> {
  const { mkdir, chmod } = await import("node:fs/promises");
  try {
    await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      await chmod(CONFIG_DIR, 0o700);
    }
  } catch {
    void 0;
  }
}

export function isPasswordFromEnv(): boolean {
  const envPassword = process.env[ENV_PASSWORD_KEY];
  return !!envPassword && envPassword.length > 0;
}

let cachedPassword: string | null | undefined;
// NOTE: Each keychain read can trigger an OS access prompt, so concurrent callers share one read.
let pendingPasswordRead: Promise<string | null> | null = null;

export async function getPasswordFromStorage(): Promise<string | null> {
  const envPassword = process.env[ENV_PASSWORD_KEY];
  if (envPassword && envPassword.length > 0) {
    return envPassword;
  }

  if (cachedPassword !== undefined) {
    return cachedPassword;
  }

  if (!pendingPasswordRead) {
    pendingPasswordRead = readPasswordFromStorage().finally(() => {
      pendingPasswordRead = null;
    });
  }
  return pendingPasswordRead;
}

async function readPasswordFromStorage(): Promise<string | null> {
  const { secrets } = await import("bun");
  try {
    const password = await secrets.get({ service: SECRETS_SERVICE, name: SECRETS_NAME });
    if (password !== null && password.length > 0) {
      cachedPassword = password;
      return password;
    }
  } catch {
    void 0;
  }

  try {
    // No `exists()` first, for the reason given in `loadSession`. A missing file throws.
    const password = await Bun.file(PASSWORD_FILE).text();
    if (password.length > 0) {
      cachedPassword = password;
      return password;
    }
  } catch {
    void 0;
  }

  cachedPassword = null;
  return null;
}

async function savePasswordToStorage(password: string): Promise<void> {
  if (cachedPassword === password) return;

  const { secrets } = await import("bun");
  const { unlink } = await import("node:fs/promises");

  try {
    await secrets.set({ service: SECRETS_SERVICE, name: SECRETS_NAME, value: password });
    try {
      const file = Bun.file(PASSWORD_FILE);
      if (await file.exists()) await unlink(PASSWORD_FILE);
    } catch {
      void 0;
    }
    return;
  } catch {
    void 0;
  }

  try {
    await ensureConfigDir();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(PASSWORD_FILE, password, { mode: 0o600 });
    await restrictToCurrentUser(PASSWORD_FILE);
  } catch (error) {
    throw new Error(`Failed to save password: ${error}`);
  }
}

async function deletePasswordFromStorage(): Promise<void> {
  const { secrets } = await import("bun");
  const { unlink } = await import("node:fs/promises");

  try {
    await secrets.delete({ service: SECRETS_SERVICE, name: SECRETS_NAME });
  } catch {
    void 0;
  }

  try {
    const file = Bun.file(PASSWORD_FILE);
    if (await file.exists()) await unlink(PASSWORD_FILE);
  } catch {
    void 0;
  }
}

export async function hasPassword(): Promise<boolean> {
  const password = await getPasswordFromStorage();
  return password !== null && password.length > 0;
}

export async function hasPasswordForAccount(account: PasswordAccount): Promise<boolean> {
  const password = await getPasswordFromStorage();
  if (!password) {
    return false;
  }

  const metadata = readPasswordMetadata();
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
    await ensureConfigDir();
    await writePasswordMetadata(account);
  }

  return isValid;
}

export async function savePassword(password: string, account?: PasswordAccount): Promise<void> {
  await savePasswordToStorage(password);
  cachedPassword = password;
  if (account) {
    await ensureConfigDir();
    await writePasswordMetadata(account);
  }
}

export async function verifyPassword(password: string): Promise<boolean> {
  const stored = await getPasswordFromStorage();
  return stored !== null && stored === password;
}

export async function clearPassword(): Promise<void> {
  await deletePasswordFromStorage();
  cachedPassword = undefined;
  await clearPasswordMetadata();
}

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

export function getPasswordFilePath(): string {
  return PASSWORD_FILE;
}
