# @repo/logger

## 0.0.4

### Patch Changes

- 27a6030: Telemetry is off for an installation where CLI 0.18.0 or earlier had saved it as on. Versions up to 0.17.0 could save that without a terminal to show the notice in, and the file doesn't say which version saved it, so that setting is no longer used. The next run in a terminal says once that telemetry is off, and `relic telemetry enable` turns it on, also where you had run it before. If telemetry was off, it stays off without a notice.

## 0.0.3

### Patch Changes

- cc33b56: The CLI sends no telemetry before its notice was shown. A run whose stderr isn't a terminal, such as one that an app or a script starts, used to count as the first run: the notice went nowhere and telemetry was on from then. Such a run now shows no notice, saves no preference and sends nothing, and the next run in a terminal shows the notice. A run in CI never counts as the first run either. `relic telemetry status`, `enable` and `disable` take `--json` and print `{ "enabled": true }` or `{ "enabled": false }`. Without a saved preference the status is off, and `enable` and `disable` fail when the preference can't be saved.

## 0.0.2

### Patch Changes

- eb07261: Tidy the TUI shortcut hints. The guide bar drops the `[key]` brackets, lays shortcuts out in evenly sized rows, and no longer lists the obvious `enter` action. Confirmation prompts (delete, archive, restore) now show their `y`/`n` choices in the guide bar instead of inline, secondary hints and dim labels are easier to read, and the password setup status uses the shared task bar. In development, log output now goes through `console` so the TUI captures it instead of drawing over the screen.

## 0.0.1

### Patch Changes

- 19a539d: Add beta support for Windows. `relic run` now starts commands on Windows with a cleared environment and an allowlist of system variables, finds `.cmd` and `.bat` shims such as `npm.cmd` through `PATHEXT`, stays alive through Ctrl+C to report the command's exit code, and loads the runner and TUI libraries correctly from the standalone `relic.exe`. Config lives in `%APPDATA%\relic`, the password file fallback is restricted to the current user on every platform, and `relic upgrade` detects the binary that is actually running (including Scoop and install-script installs) and explains how to upgrade when Windows locks `relic.exe`. A PowerShell installer is available at `irm https://withrelic.com/install.ps1 | iex`.
