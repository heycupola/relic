export { PublicApi, publicApi } from "./src/api";
export { CONVEX_SITE_URL, CONVEX_URL, SITE_URL } from "./src/constants";
export { DeviceAuthService, deviceAuth } from "./src/deviceAuth";
export {
  AuthenticationError,
  AuthNetworkError,
  InvalidJwtError,
  PasswordPromptCancelledError,
  SessionExpiredError,
} from "./src/errors";
export {
  ensureValidJwt,
  fetchJwtToken,
  getOrRefreshJwtToken,
  type Logger,
  setJwtLogger,
} from "./src/jwt";
export {
  checkPasswordRequirements,
  clearPassword,
  createPasswordStore,
  getPasswordFilePath,
  getPasswordFromStorage,
  getStoredPassword,
  getStrengthColor,
  hasPassword,
  hasPasswordForAccount,
  isKeychainAvailable,
  isPasswordFromEnv,
  type PasswordAccount,
  type PasswordKeychain,
  type PasswordPrompt,
  type PasswordPromptRequest,
  type PasswordRequirement,
  type PasswordStoreOptions,
  type PasswordValidationResult,
  savePassword,
  setPasswordPrompt,
  validatePassword,
  verifyPassword,
  verifyPasswordWithExistingKeys,
  wasPasswordTyped,
} from "./src/password";
export {
  type AccountKeys,
  canUnlock,
  clearPrivateKey,
  createPrivateKeyStore,
  getStoredPrivateKey,
  type PrivateKeyKeychain,
  type PrivateKeyStoreOptions,
  savePrivateKey,
  type StoredPrivateKeyOwner,
  unlockPrivateKey,
} from "./src/privateKey";
export { getConfigDir, isDev, KEYCHAIN_SERVICE } from "./src/paths";
export {
  clearSession,
  getJwtToken,
  getSessionFilePath,
  getSessionToken,
  hasValidSession,
  loadSession,
  type SessionChangeEvent,
  saveSession,
  updateSessionJwt,
  validateSession,
  watchSession,
} from "./src/session";
export type {
  DeviceAuthCallbacks,
  DeviceAuthOptions,
  DeviceAuthResult,
  DeviceAuthStatus,
  DeviceCodeRequest,
  DeviceCodeResponse,
  DeviceTokenRequest,
  DeviceTokenResponse,
  JwtTokenResponse,
  Session,
  SessionValidation,
} from "./src/types";
export {
  extractErrorMessage,
  isAuthorizationDenied,
  isAuthorizationPending,
  isConvexError,
  isDeviceCodeExpired,
  isSystemFunctionTimeout,
} from "./src/types";
export {
  type CachedUserKeys,
  cacheUserKeys,
  clearCachedUserKeys,
  getCachedUserKeys,
  getUserKeyCacheDb,
  initializeSchema as initializeUserKeyCacheSchema,
} from "./src/userKeyCache";
