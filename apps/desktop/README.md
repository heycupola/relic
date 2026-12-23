# Relic Desktop (macOS)

A small native menu bar and command palette client for the Relic CLI's private
vault (see `docs/credential-workflows.md` §5). It lists item **metadata only**,
adds new credentials through the CLI's stdin protocol, and generates values with
the system CSPRNG. It has no second key store and no network access for vault
data; release builds only contact the Sparkle update feed.

SwiftUI + AppKit, Swift Package Manager, with Sparkle for signed automatic
updates in release builds.

## Install

Release builds are Developer ID signed, notarized and update themselves through
Sparkle:

```sh
brew install --cask heycupola/tap/relic-desktop
```

You can also download `Relic-Desktop-<version>.zip` from a `desktop-v*` release
on GitHub. Releases require macOS 14 or later. Local `swift run` and preview
builds are ad-hoc signed and have updates disabled. Maintainers should see
[RELEASING.md](RELEASING.md) for signing, notarization, Sparkle keys and the
Homebrew cask.

## Requirements

- macOS 14 or later, Xcode 16+ / Swift 6 toolchain
- A Relic CLI that implements `relic vault list --json` and `relic vault add --stdin`
- Expiration review needs a CLI with `relic vault list --json --with-expiry`.
  Older CLI builds still support the basic list.

## Build, test, run

```sh
cd apps/desktop
swift build                 # debug build; resolves Sparkle via SwiftPM
swift test                  # unit tests, synthetic data and mocks only
swift run RelicDesktop      # runs as a menu bar app (no Dock icon)
./scripts/bundle.sh         # optional: ad-hoc signed .build/Relic Desktop.app
```

The Swift build output stays in `.build/` (git-ignored). `scripts/bundle.sh`
reads `VERSION`, `BUILD_NUMBER`, `SIGN_IDENTITY` and `UPDATE_FEED_URL` from the
environment, embeds Sparkle and signs the app bundle. To package the app,
standalone CLI, native libraries, and the Relic Chrome extension for the current Mac,
run `sh scripts/package-preview.sh` from `apps/desktop`. It expects installed Bun
workspace dependencies and the runner's Cargo dependencies already cached.
It writes `dist/Relic-Preview-darwin-{arm64,x64}.zip`, verifies the app signature
and checks the archive. Preview builds disable the Sparkle feed. The script
doesn't install anything, sign in, notarize or publish a release. See
[the included setup notes](PREVIEW.md).

## First run

1. Click the Relic icon in the menu bar (or press the global shortcut, default **⌃⌥R**).
2. Press **↩** to open Settings, enter the absolute path of `relic` (for example
   `/opt/homebrew/bin/relic` or `~/.bun/bin/relic` written out in full), or use **Choose…**.
3. Click **Trust**. The app records the resolved path and a SHA-256 of the file.
4. Press **esc**, then **↩** to unlock with Touch ID or your login password.

## Review expirations

Select **Review** or press **⌘5** to filter to expired items, credentials due in
the next 30 days and unreadable certificates. The number on the button counts
the whole vault. Search and kind filters still apply. The list uses the earliest
expiration reported by the CLI, including certificates in a chain. Undated
items aren't counted. Time labels update locally every minute; use **⌘R** to
reload changed items.

Select **Set expiration** when adding an item. The app converts your local time
to UTC and sends it with the other fields in a single encrypted-vault write.
To adjust an existing item, copy its reference and use `relic vault expiry ITEM_ID --at TIMESTAMP`
or `relic vault expiry ITEM_ID --clear`. A local expiry does not revoke a provider token.

## Approve agent commands

When the Relic CLI runs `relic mcp` (`--approval ask`, the default) or `--approval session`, each
command that needs secrets is sent to this app over a local Unix socket at
`~/.config/relic/desktop/approval.sock`. The app shows the exact command and
arguments, working directory, secret key names (never values), environment,
folder, scope, credential source and timeout. **Allow once** and **Allow for
session** require Touch ID or your login password every time; **Deny** and
closing the window refuse the request. Up to four requests wait in line.

If the app isn't running, or its socket isn't available, the CLI falls back to
its macOS dialog or controlling-terminal prompt. The approval mode stays fixed
by the MCP server's startup flags; nothing in a tool call can change it or
answer the prompt. The app listens only while it is open.

## Keyboard

| Where      | Keys               | Action                                |
| ---------- | ------------------ | ------------------------------------- |
| Anywhere   | ⌃⌥R (configurable) | Toggle the command palette            |
| Search     | type, ↑ ↓          | Filter and move the selection         |
| Search     | ↩                  | Copy the selected item's reference ID |
| Search     | ⇧⌘C                | Copy reference ID                     |
| Search     | ⌘1 … ⌘4            | All / API / Login / Secret filter     |
| Search     | ⌘5                 | Toggle expiration review              |
| Search     | ⌘N, ⌘R, ⌘L         | New credential, reload, lock          |
| Search     | esc                | Clear query, clear filter, then close |
| New        | ⌘G, ⌘↩, esc        | Generate, save, cancel                |
| Everywhere | ⌘, and ⌘Q          | Settings, quit                        |

Locked, unlock, loading, empty, no-match, error and setup states each have one
primary action on **↩** (or the shortcut shown on the button).

## Security model

- **Trusted executable only.** The CLI is run from a user-configured absolute
  path. PATH, the working directory, `~`, `.`/`..` and relative paths are never
  used. The file must be a regular, executable, non-setuid file owned by you or
  root, and neither it nor any parent directory may be writable by other users
  (group write is allowed only for wheel/admin). It is pinned by resolved path
  and SHA-256 and re-verified before every command. A CLI update therefore asks
  you to trust it again.
- **No shell.** `Process` is launched directly with a fixed argument array
  (`vault list --json --with-expiry`, `vault add --stdin`), working directory `/`, and stdin
  set to `/dev/null` unless a payload is sent.
- **Sanitized environment.** Built from scratch: `HOME`/`USER` from the
  password database, a fixed `PATH` (the executable's directories plus system
  directories, skipping any that other users can write), `LANG`, `TERM=dumb`,
  `NO_COLOR`, and a validated `TMPDIR`. Tokens such as `RELIC_API_KEY`,
  `RELIC_SERVICE_TOKEN` or `DEV` are never inherited.
- **Bounded.** List: 20 s timeout, 8 MiB stdout. Add: 45 s, 64 KiB stdout.
  stderr: 64 KiB. Exceeding a limit stops the process (SIGTERM, then SIGKILL).
  The list decoder reads only the documented keys, caps item count and field
  sizes, and strips control and bidirectional-override characters from names.
- **Values.** Entered in `SecureField`s (with an explicit show toggle) and sent
  only as the stdin JSON document. They're never put in arguments, the
  environment, logs, notifications, files, `UserDefaults` or the clipboard.
  Drafts are wiped on save, cancel, kind change, leaving the form and lock.
  Error text from the CLI is stripped of terminal escapes, has the submitted
  values and long token-like strings redacted, and is truncated.
- **Clipboard.** Only an item's opaque reference ID is ever copied, marked
  `org.nspasteboard.TransientType` so clipboard managers can skip it. The app
  doesn't read your clipboard by default. If you enable clipboard clearing in
  Settings, it checks once after saving and clears only a value you just saved.
- **Lock.** Unlock requires LocalAuthentication (`deviceOwnerAuthentication`:
  Touch ID or login password) unless you turn that off, and turning it off
  needs authentication too. The app locks after inactivity (1, 5, 15 or 60
  minutes; default 5), when the Mac sleeps, the screen locks, the screen saver
  starts, the session switches, or when the CLI path or the authentication
  setting changes. Locking clears all metadata from memory.
- **Global shortcut** uses Carbon `RegisterEventHotKey`, which needs no
  Accessibility permission and observes no other keystrokes.
- **Agent approvals.** The listener creates `~/.config/relic/desktop` with mode
  `0700`, binds `approval.sock` (`0600`) there, and writes a random per-launch
  token to `token` (`0600`). The CLI sends the token with each request; the app
  signs every decision with HMAC-SHA256 over the request ID and decision, so a
  process that only knows the socket path can't approve anything. Requests are
  size- and field-bounded, and untrusted text is escaped so control, bidi and
  zero-width characters stay visible. The app never receives secret values and
  never fetches them; key names come from a names-only lookup. Approval always
  calls LocalAuthentication (`deviceOwnerAuthentication`), even when the vault
  list's own authentication setting is off. As with the rest of the app, this
  is a UI gate: any process already running as your user could read the token
  file or replace the socket. It protects the decision from the agent, not from
  malware running as you. Approval is not a sandbox.
- **Updates.** Release builds check the Sparkle feed at
  `https://raw.githubusercontent.com/heycupola/relic/desktop-appcast/appcast.xml`.
  The app requires a signed feed and signed release notes, verifies every
  update archive's EdDSA signature before extracting it, and Sparkle checks the
  new app's code signature before installing. Updates can be checked manually
  or turned off in Settings. Preview and `swift run` builds don't enable the
  updater.
- **Persistence.** Only preferences are saved (suite `com.relic.desktop`): the
  trusted path and hash, the authentication and auto-lock settings, the shortcut,
  the clipboard option, and Sparkle's update preferences.

## Limits and caveats

- LocalAuthentication is a UI gate, not encryption. Anything that can already
  run the CLI as your user can read the same metadata without this app.
- Swift `String`s can't be reliably zeroed. Values are dropped as soon as
  possible and the stdin buffer is overwritten after use, but copies may remain
  in process memory until it's reused. Revealing a value switches to a plain
  `TextField`, which macOS Accessibility clients can read.
- The executable is checked, then run. A race between those steps (TOCTOU) is
  narrowed by re-verifying before every command but not eliminated. If the CLI
  is a script (`#!/usr/bin/env bun`), its interpreter is found on the
  sanitized PATH but isn't hash-pinned.
- The app can't answer interactive CLI prompts. If the CLI needs a login or a
  password, it fails fast and the app shows "Signed out" or "The CLI is locked"
  with the next step. Classification uses the `--json` error envelope
  (`{"error":{"code","message"}}` on stdout) when present and otherwise matches
  stderr wording.
- The copied reference is the item `id` (validated as `[A-Za-z0-9_-]{1,128}`,
  the CLI's reference format) for use with `relic vault show|link|reveal <id>`
  in Terminal. No field can be revealed or copied from this app.
- Only `api`, `login` and `secret` items can be created. Other kinds appear in the list but aren't editable.
- Grandchild processes that keep the pipes open aren't killed. The app stops
  waiting after a grace period.
- Release builds are Developer ID signed and notarized; `swift run` and preview
  builds are ad-hoc signed and don't update. The app isn't configured as a login
  item. `swift run` shows "RelicDesktop" in the Touch ID prompt; the bundled app
  shows "Relic Desktop".

## Manual device checks

Run these against a disposable test account with synthetic credentials only:
each setup error in Settings (relative path, directory, world-writable file);
locked → cancel Touch ID → locked with message; unlock → loading → empty state;
add API, login and secret (with generate and reveal); search ranking, arrow keys,
↩ copy reference; auto-lock timer and screen-lock lock; signed-out CLI; CLI
replaced after trust → "needs review"; VoiceOver labels and announcements
across these states.
