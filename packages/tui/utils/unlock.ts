import {
  canUnlock,
  getStoredPrivateKey,
  hasPasswordForAccount,
  isPasswordFromEnv,
  type RecoveryAccount,
} from "@repo/auth";

export const NO_KEYCHAIN_MESSAGE =
  "Unlocked. This device has no keychain, so Relic asks again after a restart.";

/** Whether this device opens the keys of the account, with its saved key or its saved password. */
export async function canOpenAccount(account: RecoveryAccount): Promise<boolean> {
  const { id: userId, email, publicKey, encryptedPrivateKey, salt } = account;
  if (!(await canUnlock(publicKey))) return false;
  if (!isPasswordFromEnv() && (await getStoredPrivateKey(publicKey))) return true;
  // The saved password can be an old one, so it is tried on the keys.
  return hasPasswordForAccount({ userId, email, encryptedPrivateKey, salt });
}
