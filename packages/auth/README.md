# @repo/auth

Authentication and session management for Relic. Handles device code OAuth, JWT tokens, password storage, and session persistence.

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

| Export                                                                | Description                           |
| --------------------------------------------------------------------- | ------------------------------------- |
| `getPasswordFromStorage()`                                            | Read password (env > keychain > file) |
| `savePassword(password, account?)`                                    | Save to keychain, fallback to file    |
| `clearPassword()`                                                     | Remove from keychain and file         |
| `hasPassword()`                                                       | Check if password exists              |
| `isPasswordFromEnv()`                                                 | Whether `RELIC_PASSWORD` is set       |
| `verifyPassword(password)`                                            | Compare with stored password          |
| `verifyPasswordWithExistingKeys(password, encryptedPrivateKey, salt)` | Decrypt private key to verify         |
| `validatePassword(password)`                                          | Validation result                     |
| `checkPasswordRequirements(password)`                                 | Requirement checklist                 |

### User Key Cache

| Export                    | Description              |
| ------------------------- | ------------------------ |
| `getUserKeyCacheDb()`     | SQLite database instance |
| `getCachedUserKeys(db)`   | Read cached keys         |
| `cacheUserKeys(db, keys)` | Write keys to cache      |
| `clearCachedUserKeys(db)` | Clear cached keys        |

Pass the database returned by `await getUserKeyCacheDb()` to the cache helpers. This cache holds encrypted user key material, not the CLI's per-project secret cache.

### Errors

| Export                | Description     |
| --------------------- | --------------- |
| `AuthenticationError` | Base auth error |
| `SessionExpiredError` | Session expired |
| `InvalidJwtError`     | No valid JWT    |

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
3. `password` file in the config directory

## Storage

| File                 | Location           | Format                                                                        |
| -------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `session.json`       | `~/.config/relic/` | JSON (`sessionToken`, `tokenType`, `expiresAt`, `jwtToken?`, `jwtExpiresAt?`) |
| `password`           | `~/.config/relic/` | Plaintext                                                                     |
| `password-meta.json` | `~/.config/relic/` | Account ID, optional email, and save timestamp when an account is supplied    |
| `relic.db`           | `~/.config/relic/` | SQLite with `user_keys` table                                                 |

On Windows, `~/.config/relic/` is replaced with `%APPDATA%/relic/`.

The `password` fallback is written with mode `0600` on Unix. On Windows, `restrictToCurrentUser` removes inherited ACEs and grants access only to the current user's SID via `icacls` (best-effort).

`session.json` and `password-meta.json` are replaced in one step (`replaceFile` writes a `0600` temporary file beside the target and renames it over), and read in one step. Commands run side by side, and one that reads half a file takes it for no session. `clearSession` and `clearPassword` also remove a temporary file that a stopped write left behind.

### Dev mode isolation

When `DEV=true`, the config directory changes to `~/.config/relic-dev/` on macOS and Linux or `%APPDATA%\relic-dev\` on Windows. The keychain service changes to `com.relic.tui.dev`. This keeps development sessions, passwords, and user key caches separate from production.

## Development

```bash
bun test
```
