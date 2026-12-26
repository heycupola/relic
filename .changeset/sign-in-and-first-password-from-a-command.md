---
"@repo/cli": minor
"@repo/auth": patch
---

`relic login --json` signs in without opening a browser. It prints the code to approve and then the result, one JSON document per line, and it asks the server about a stored session before it says `logged_in`. Its errors are `login_denied`, `login_expired` and `network`. Without `--json`, a denied or expired sign-in now ends with its own sentence.

`relic password set` creates the encryption keys of a new account and stores the master password on this device, at a hidden prompt or with `--stdin --json`. The standalone binary has no terminal UI, so this was not possible there before. An account that has keys answers `keys_exist`. The messages for an account without keys, and for a device without a stored password, now name `relic password set` and `relic password unlock`.

When a password was changed or created but couldn't be stored on the device, the error code is `password_not_saved`.
