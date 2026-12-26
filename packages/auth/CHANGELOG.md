# @repo/auth

## 0.0.4

### Patch Changes

- cc33b56: `relic login --json` signs in without opening a browser. It prints the code to approve and then the result, one JSON document per line, and it asks the server about a stored session before it says `logged_in`. Its errors are `login_denied`, `login_expired` and `network`. Without `--json`, a denied or expired sign-in now ends with its own sentence.

  `relic password set` creates the encryption keys of a new account and stores the master password on this device, at a hidden prompt or with `--stdin --json`. The standalone binary has no terminal UI, so this was not possible there before. An account that has keys answers `keys_exist`. The messages for an account without keys, and for a device without a stored password, now name `relic password set` and `relic password unlock`.

  When a password was changed or created but couldn't be stored on the device, the error code is `password_not_saved`.

- Updated dependencies [cc33b56]
  - @repo/backend@0.4.1

## 0.0.3

### Patch Changes

- 7f8ec1d: Scripts and apps can do more with the CLI's JSON output. `relic whoami`, `relic logout`, `relic import`, `relic rollback`, `relic rotation set` and `relic rotation clear` now accept `--json`. `relic import --json` needs `--dry-run` or `--yes`, and `relic rollback --json` needs `--yes`.

  The new `relic password unlock` command checks your master password and stores it on this device, from a hidden prompt or stdin.

  `relic projects --json` also shows what you can manage, organization access, protected environments, rotation policies and what could not be loaded. `relic secrets --json --details` adds IDs, value types, dates, the last editor and rotation policies. `relic history --reveal --version <n>` decrypts only one version.

  `--json` errors have four new codes: `password_required`, `password_incorrect`, `no_keys` and `network`. `relic history --json`, `relic rotation status --json` and commands called with a missing or unknown option now print their errors as JSON too. `relic history --json --reveal` now always needs `--yes`.

  Fixed: when the server can't be reached, commands and the terminal UI say "Couldn't reach Relic" instead of "Not logged in". Refreshing the session times out after 30 seconds, and `relic projects` fails instead of listing projects without their environments.

- 7f8ec1d: Fixed: commands that run at the same time, or a command beside the terminal UI, could answer "Not logged in" when one of them had just refreshed the session. The session file is now replaced in one step and read in one step, and it is written with mode `0600`.

## 0.0.2

### Patch Changes

- 8fb270d: Ask for keychain access only once when the TUI starts. On macOS, opening the TUI used to show the "relic wants to access key com.relic.tui" prompt twice, because two parts of the TUI read the stored password at the same time before the first read finished. Concurrent reads now share a single keychain request.

## 0.0.1

### Patch Changes

- 19a539d: Add beta support for Windows. `relic run` now starts commands on Windows with a cleared environment and an allowlist of system variables, finds `.cmd` and `.bat` shims such as `npm.cmd` through `PATHEXT`, stays alive through Ctrl+C to report the command's exit code, and loads the runner and TUI libraries correctly from the standalone `relic.exe`. Config lives in `%APPDATA%\relic`, the password file fallback is restricted to the current user on every platform, and `relic upgrade` detects the binary that is actually running (including Scoop and install-script installs) and explains how to upgrade when Windows locks `relic.exe`. A PowerShell installer is available at `irm https://withrelic.com/install.ps1 | iex`.
- Updated dependencies [9c05d01]
- Updated dependencies [aac60a8]
- Updated dependencies [aac60a8]
- Updated dependencies [aac60a8]
- Updated dependencies [aac60a8]
- Updated dependencies [2e6fad8]
  - @repo/backend@0.1.0
