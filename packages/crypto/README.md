# @repo/crypto

Cryptographic primitives for Relic. Handles key generation, encryption, decryption, and password-based key derivation.

## Algorithms

| Algorithm   | Usage                               | Parameters                                                 |
| ----------- | ----------------------------------- | ---------------------------------------------------------- |
| RSA-OAEP    | Asymmetric encryption, key wrapping | 2048-bit, SHA-256                                          |
| AES-256-GCM | Symmetric encryption                | 12-byte IV prepended to ciphertext                         |
| Argon2id    | Password-based key derivation       | 64 MiB memory, 3 iterations, parallelism 4, 32-byte output |
| HKDF-SHA256 | Service account key derivation      | `relic-service-account` context, 32-byte output            |
| HKDF-SHA256 | Recovery code and passkey keys      | `relic-unlock-v1` and the kind as context, 32-byte output  |

## Exports

### Key Generation

| Function               | Description                  |
| ---------------------- | ---------------------------- |
| `generateRSAKeyPair()` | RSA-OAEP 2048-bit key pair   |
| `generateAESKey()`     | AES-256-GCM key              |
| `generateSalt()`       | 16-byte random salt (base64) |
| `generateIV()`         | 12-byte random IV            |

### Key Derivation

| Function                                | Description                       |
| --------------------------------------- | --------------------------------- |
| `deriveKeyFromPassword(password, salt)` | Argon2id password to AES-256 key  |
| `deriveKeyFromToken(token, salt)`       | HKDF service token to AES-256 key |

### Key Import / Export

| Function                   | Description                 |
| -------------------------- | --------------------------- |
| `exportPublicKey(key)`     | CryptoKey to base64 (SPKI)  |
| `exportPrivateKey(key)`    | CryptoKey to base64 (PKCS8) |
| `importPublicKey(base64)`  | Base64 to CryptoKey (SPKI)  |
| `importPrivateKey(base64)` | Base64 to CryptoKey (PKCS8) |

### Private Key Storage

| Function                                                    | Description                                           |
| ----------------------------------------------------------- | ----------------------------------------------------- |
| `encryptPrivateKeyWithPassword(privateKey, password, salt)` | AES-GCM encrypt private key with password-derived key |
| `decryptPrivateKeyWithPassword(encrypted, password, salt)`  | Decrypt and import private key                        |

### RSA Encryption

| Function                           | Description                  |
| ---------------------------------- | ---------------------------- |
| `encryptWithRSA(publicKey, data)`  | Encrypt data (max 190 bytes) |
| `decryptWithRSA(privateKey, data)` | Decrypt RSA ciphertext       |

### AES Encryption

| Function                                           | Description                       |
| -------------------------------------------------- | --------------------------------- |
| `encryptWithAES(key, plaintext, additionalData?)`  | AES-256-GCM encrypt, IV prepended |
| `decryptWithAES(key, ciphertext, additionalData?)` | AES-256-GCM decrypt               |

### Key Wrapping

| Function                                      | Description                         |
| --------------------------------------------- | ----------------------------------- |
| `wrapAESKeyWithRSA(aesKey, rsaPublicKey)`     | Wrap AES key with RSA public key    |
| `unwrapAESKeyWithRSA(wrapped, rsaPrivateKey)` | Unwrap AES key with RSA private key |
| `wrapAESKeyWithAES(innerKey, outerKey)`       | Wrap AES key with another AES key   |
| `unwrapAESKeyWithAES(wrapped, outerKey)`      | Unwrap AES key with another AES key |

### High-Level Helpers

| Function                                                                         | Description                                                                                         |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `createUserKeys(password)`                                                       | Generate RSA pair, encrypt private key, return `SerializedKeyPair`                                  |
| `createProjectKey(userPublicKey)`                                                | Generate AES project key, wrap with user RSA public key                                             |
| `unwrapProjectKey(wrappedKey, encryptedPrivateKey, password, salt)`              | Unwrap project key using user credentials                                                           |
| `createServiceAccountKeys(token)`                                                | Generate and protect a service account key pair                                                     |
| `decryptServiceAccountPrivateKey(encryptedPrivateKey, token, salt)`              | Decrypt and import the service account private key                                                  |
| `unwrapProjectKeyWithServiceToken(wrappedKey, encryptedPrivateKey, token, salt)` | Unwrap the project key using the service account                                                    |
| `encryptSecret(projectKey, plaintext)`                                           | Encrypt a secret value with project AES key                                                         |
| `encryptBoundSecret(projectKey, plaintext, location)`                            | Encrypt a secret value bound to its environment, folder, and name. No client writes this format yet |
| `decryptSecret(projectKey, ciphertext, location)`                                | Decrypt a secret value in either format                                                             |

See [Binding secret values to their location](../../docs/bound-secrets.md) for the bound format.

### Other ways to open the private key (`@repo/crypto/unlock`)

This module needs only Web Crypto, so the website uses it as it is. The [whitepaper](../../apps/docs/security/whitepaper.mdx#other-ways-to-open-the-private-key) describes the formats and the [threat model](../../apps/docs/security/threat-model.mdx#recovery-code-passkeys-and-linked-devices) their limits.

| Function                                                           | Description                                                                             |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `generateRecoveryCode()`                                           | 150 random bits and a checksum, in 8 groups of 4 characters                             |
| `normalizeRecoveryCode(input)`                                     | The one spelling of a typed code. Throws `INVALID_CODE` for a mistake                   |
| `wrapWithRecoveryCode(privateKey, publicKey, code)`                | An encrypted copy of the private key that the code opens                                |
| `unwrapWithRecoveryCode(wrapped, publicKey, code)`                 | Open it. Pass the account's current public key                                          |
| `PASSKEY_PRF_INPUT`                                                | The WebAuthn PRF input. Changing it makes every stored passkey copy unreadable          |
| `wrapWithPasskey(privateKey, publicKey, prfOutput)`                | The same copy for a passkey's 32-byte PRF result. Never send that result to the backend |
| `unwrapWithPasskey(wrapped, publicKey, prfOutput)`                 | Open it                                                                                 |
| `createDeviceLinkKeys(accountPublicKey)`                           | One-time key pair and code of a device that asks for the private key                    |
| `deviceLinkCode(requestPublicKey, accountPublicKey)`               | The code of a request. Slow on purpose: 600,000 rounds of PBKDF2                        |
| `matchesDeviceLinkCode(input, requestPublicKey, accountPublicKey)` | Compare what a person typed. Always call it before `sealForDevice`                      |
| `sealForDevice(privateKey, accountPublicKey, requestPublicKey)`    | Encrypt the private key for the waiting device                                          |
| `openFromDevice(sealed, accountPublicKey, request)`                | Open it there. It isn't signed: it proves a matching key pair, not who sent it          |
| `serializePrivateKey(privateKey)`                                  | The private key as text, for the keychain of a device only                              |
| `parsePrivateKey(serialized, publicKey)`                           | Read it. Throws `KEY_MISMATCH` when the account has other keys by now                   |
| `isKeyPair(privateKey, publicKey)`                                 | Whether the two belong together                                                         |

`UnlockError` has the code `INVALID_CODE`, `WRONG_KEY`, or `KEY_MISMATCH`.

### Types

| Type                | Description                                 |
| ------------------- | ------------------------------------------- |
| `RSAKeyPair`        | `{ publicKey, privateKey }`                 |
| `SerializedKeyPair` | `{ publicKey, encryptedPrivateKey, salt }`  |
| `CryptoError`       | Error class with `code`, `message`, `cause` |
| `CryptoErrorCode`   | Union of error codes                        |

## Dependencies

- `hash-wasm` -- Argon2id key derivation
- Web Crypto API -- RSA, AES, HKDF, random bytes

## Development

```bash
bun test
```
