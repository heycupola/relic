# @repo/auth

## 0.2.0

### Minor Changes

- 23ec278: Making a recovery code, resetting the master password without a code, and approving a device now ask for the login password of your computer on macOS and Linux, in the CLI and the terminal app. `relic agent guard` refuses these commands, `relic recovery remove`, `relic password change`, `relic unlock --device` and the terminal app itself when a coding agent tries to run them, also inside `script`, `expect`, `tmux`, `screen` or `sh -c`.
- 23ec278: Losing your master password no longer has to mean losing your secrets. Create a recovery code with `relic recovery create`, in the terminal app or on the website, and keep it outside Relic. It opens your secrets and sets a new master password. `relic password reset` does the same on a device that still has your key. On a new device, `relic unlock --device` shows a code, and you approve it on a device or in a browser that is already unlocked. On the website, a passkey that supports it can unlock your secrets, and a new account can start with a passkey and a recovery code instead of a master password. Relic's server still can't open anything, so if you lose every way in, nobody can recover your secrets. Existing accounts have no recovery code until you create one.

### Patch Changes

- Updated dependencies [23ec278]
- Updated dependencies [23ec278]
- Updated dependencies [23ec278]
- Updated dependencies [23ec278]
  - @repo/backend@0.7.0
  - @repo/crypto@0.3.0

## 0.1.0

### Minor Changes

- cfbb8f5: The master password is no longer written to a file. On a device without a keychain that Relic can use, it was saved in plain text in `~/.config/relic/password` (`%APPDATA%\relic\password` on Windows). There it now stays only in the memory of the running process: a CLI command asks for it in a terminal when it needs it, and the terminal UI asks at each start. Nothing changes on a device with a keychain.

  A script on a device without a keychain that relied on the file now fails with `password_required`. Use a service account with `RELIC_SERVICE_TOKEN` there. On such a device `relic password unlock` fails with `password_not_saved`, because there is nowhere to save the password.

  A `password` file that exists is moved into a keychain that works and is empty, and deleted when the keychain already holds the same password. Without a keychain Relic doesn't use it, and deletes it when you type the password that it holds. Setting, changing or unlocking the password and `relic logout` delete it too.

### Patch Changes

- Updated dependencies [3b8a0b4]
  - @repo/backend@0.5.0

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
