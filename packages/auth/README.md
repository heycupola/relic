# @repo/auth

Authentication and session management for Relic. Handles device code OAuth, JWT tokens, password and private key storage, and session persistence.

## Exports

### Device Auth

| Export       | Description                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------- |
| `deviceAuth` | Device code OAuth service (`requestDeviceCode`, `pollForToken`, `startAuth`, `stopPolling`) |
| `publicApi`  | Convex HTTP client for device auth endpoints                                                |

### Session

| Export                             | Description                                                      |
| ---------------------------------- | ---------------------------------------------------------------- |
| `loadSession()`                    | Read session from file                                           |
| `saveSession(session)`             | Write session to file                                            |
| `clearSession()`                   | Delete session file                                              |
| `validateSession()`                | Returns `{ isValid, isExpired, session }`                        |
| `hasValidSession()`                | Boolean check                                                    |
| `getSessionToken()`                | Session token string                                             |
| `getJwtToken()`                    | Cached JWT, or `null` if missing or near expiry                  |
| `updateSessionJwt(jwt, expiresAt)` | Update JWT in session file                                       |
| `watchSession(callback)`           | Watch session file for changes (`created`, `deleted`, `changed`) |

### JWT

| Export                        | Description                                 |
| ----------------------------- | ------------------------------------------- |
| `ensureValidJwt()`            | Return valid JWT or throw `InvalidJwtError` |
| `fetchJwtToken(sessionToken)` | Fetch JWT from auth endpoint                |
| `getOrRefreshJwtToken()`      | Use cached JWT or refresh                   |
| `setJwtLogger(logger)`        | Set logger for JWT operations               |

### Password

| Export                                                                | Description                                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `getStoredPassword()`                                                 | Read password (env > process memory > keychain), never asks                    |
| `getPasswordFromStorage()`                                            | The same, then the registered prompt where there is no keychain                |
| `setPasswordPrompt(prompt)`                                           | Register how to ask a person, or `null` for nobody                             |
| `savePassword(password, account?)`                                    | Hold in memory and save to keychain. `false` when the keychain did not take it |
| `isKeychainAvailable()`                                               | Whether the keychain could be read                                             |
| `wasPasswordTyped()`                                                  | Whether the password came from the prompt                                      |
| `clearPassword()`                                                     | Remove from memory, the keychain, and the old file                             |
| `createPasswordStore(options?)`                                       | A store with its own state, for tests                                          |
| `hasPassword()`                                                       | Check if password exists                                                       |
| `isPasswordFromEnv()`                                                 | Whether `RELIC_PASSWORD` is set                                                |
| `verifyPassword(password)`                                            | Compare with stored password                                                   |
| `verifyPasswordWithExistingKeys(password, encryptedPrivateKey, salt)` | Decrypt private key to verify                                                  |
| `validatePassword(password)`                                          | Validation result                                                              |
| `checkPasswordRequirements(password)`                                 | Requirement checklist                                                          |

### Private Key

A device that got the private key from another device or with a recovery code has no password to store. It keeps the key itself, in the keychain or only in memory.

| Export                            | Description                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| `unlockPrivateKey(keys)`          | The private key from `RELIC_PASSWORD`, the stored key, or the password. `null` without any |
| `canUnlock(publicKey?)`           | Whether this device has one of them. Never asks, and doesn't check a password              |
| `savePrivateKey(key, owner)`      | Hold in memory and save to the keychain. `false` when the keychain did not take it         |
| `getStoredPrivateKey(publicKey?)` | The stored key, or `null` when the account has another public key by now                   |
| `clearPrivateKey()`               | Remove it from memory and the keychain                                                     |
| `createPrivateKeyStore(options?)` | A store with its own state, for tests                                                      |

Pass the account's public key where you know it. Only then is a key from before a key rotation noticed.

### Recovery and Device Links

`src/recovery.ts` and `src/deviceLink.ts` hold what the CLI and the terminal UI share: making, checking and removing a recovery code, setting a new master password without the old one, asking another device for the private key, and approving one. The calls to the backend are injected (`RecoveryBackend`, `DeviceLinkBackend`). `approveDevice()` checks the code against the public key before it encrypts anything.

### User Key Cache

| Export                    | Description              |
| ------------------------- | ------------------------ |
| `getUserKeyCacheDb()`     | SQLite database instance |
| `getCachedUserKeys(db)`   | Read cached keys         |
| `cacheUserKeys(db, keys)` | Write keys to cache      |
| `clearCachedUserKeys(db)` | Clear cached keys        |

Pass the database returned by `await getUserKeyCacheDb()` to the cache helpers. This cache holds encrypted user key material, not the CLI's per-project secret cache.

### Errors

| Export                         | Description                    |
| ------------------------------ | ------------------------------ |
| `AuthenticationError`          | Base auth error                |
| `SessionExpiredError`          | Session expired                |
| `InvalidJwtError`              | No valid JWT                   |
| `PasswordPromptCancelledError` | The person entered no password |

### Helpers

| Export                     | Description                      |
| -------------------------- | -------------------------------- |
| `isConvexError()`          | Check if error is a Convex error |
| `extractErrorMessage()`    | Extract message from error       |
| `isAuthorizationPending()` | Check for pending device auth    |
| `isAuthorizationDenied()`  | Check for denied device auth     |
| `isDeviceCodeExpired()`    | Check for expired device code    |

## Device Code Flow

1. `publicApi.requestDeviceCode()` returns `{ device_code, user_code, verification_uri_complete }`
2. Browser opens `verification_uri_complete`
3. `deviceAuth.pollForToken(device_code)` polls at the configured interval
4. On approval, the session is saved to `session.json` in the [config directory](#storage)

## Password Priority

1. `RELIC_PASSWORD` environment variable
2. System keychain (`com.relic.tui`): macOS Keychain, libsecret, or Windows Credential Manager

The stored private key (keychain entry `private-key`) comes between the two when `unlockPrivateKey()` opens the account.

A password that the process already holds comes before the keychain. Where the keychain can't be read, `getPasswordFromStorage()` asks through the prompt of `setPasswordPrompt()`, once per process, and throws `PasswordPromptCancelledError` when the person cancels. The password is never written to a file.

## Storage

| File                 | Location           | Format                                                                        |
| -------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `session.json`       | `~/.config/relic/` | JSON (`sessionToken`, `tokenType`, `expiresAt`, `jwtToken?`, `jwtExpiresAt?`) |
| `password-meta.json` | `~/.config/relic/` | Account ID, optional email, and save timestamp when an account is supplied    |
| `relic.db`           | `~/.config/relic/` | SQLite with `user_keys` table                                                 |

On Windows, `~/.config/relic/` is replaced with `%APPDATA%/relic/`.

Older versions wrote a plaintext `password` file where the keychain failed. It is moved into a keychain that works and is empty, and deleted when the keychain holds the same password. Without a keychain it is not read as a password, and it is deleted only once the same password was typed. `savePassword()` and `clearPassword()` delete it too.

`session.json` and `password-meta.json` are replaced in one step (`replaceFile` writes a `0600` temporary file beside the target and renames it over), and read in one step. Commands run side by side, and one that reads half a file takes it for no session. `clearSession` and `clearPassword` also remove a temporary file that a stopped write left behind.

### Dev mode isolation

When `DEV=true`, the config directory changes to `~/.config/relic-dev/` on macOS and Linux or `%APPDATA%\relic-dev\` on Windows. The keychain service changes to `com.relic.tui.dev`. This keeps development sessions, passwords, and user key caches separate from production.

## Development

```bash
bun test
```
