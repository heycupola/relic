# Relic Desktop (macOS)

A native client for the Relic CLI: the personal vault (see
`docs/credential-workflows.md` §5) and your projects, with a main window, a menu bar
item and a command palette. It lists names and metadata, and shows or copies the value
of one project secret at a time after Touch ID or the login password. Vault items are
**metadata only**. New values go to the CLI over stdin, and New Credential can generate one
with the system CSPRNG. The app has no second key store and makes no network requests for
vault or project data; release builds only contact the Sparkle update feed.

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
- Links and field names in the main window need `relic vault show <id> --json`.
- Projects work with CLI 0.16.1. These parts need a CLI newer than 0.16.1:
  - restoring a version, and undoing a delete
  - setting or removing a rotation policy
  - unarchiving a project
  - changing a secret's scope without entering its value again
  - recording reads in the project's activity log
  - a secret's type, modified date and last editor, and sorting secrets by date
  - the signed-in account and its plan in the sidebar
  - the lock on a protected environment, an environment's rotation policy, and
    **Every member** on a project's page

## Build, test, run

```sh
cd apps/desktop
swift build                 # debug build; resolves Sparkle via SwiftPM
swift test                  # unit tests, synthetic data and mocks only
swift run RelicDesktop      # runs the app and opens its main window
./scripts/bundle.sh         # optional: ad-hoc signed .build/Relic Desktop.app
```

The Swift build output stays in `.build/` (git-ignored). `scripts/bundle.sh`
reads `VERSION`, `BUILD_NUMBER`, `SIGN_IDENTITY` and `UPDATE_FEED_URL` from the
environment, embeds Sparkle, compiles the accent color in `Resources/Assets.xcassets`
and signs the app bundle. The accent color needs `actool` from Xcode. With only the
Command Line Tools, the script prints a warning and the app uses the system accent.
To package the app,
standalone CLI, native libraries, and the Relic Chrome extension for the current Mac,
run `sh scripts/package-preview.sh` from `apps/desktop`. It expects installed Bun
workspace dependencies and the runner's Cargo dependencies already cached.
It writes `dist/Relic-Preview-darwin-{arm64,x64}.zip`, verifies the app signature
and checks the archive. Preview builds disable the Sparkle feed. The script
doesn't install anything, sign in, notarize or publish a release. See
[the included setup notes](PREVIEW.md).

## First run

1. Open Relic Desktop. Its window shows **Connect the Relic CLI**.
2. Enter the absolute path of `relic` (for example `/opt/homebrew/bin/relic` or
   `~/.bun/bin/relic` written out in full), or use **Choose…**. The field starts
   empty: the app doesn't look for `relic` itself.
3. Click **Trust**. The app records the resolved path and a SHA-256 of the file.
4. Unlock with Touch ID or your login password.

To use another file later, open Settings (**⌘,**).

## Windows, Dock and menu bar

The main window has three columns:

- **Sidebar:** the vault, then your projects. **Vault** has All Items, Review and one
  row per kind. API Keys, Logins and Secrets are always there. Other kinds appear when
  an item uses them. Projects are grouped into **Projects**, one section per
  organization, **Shared with Me** and **Archived**. A project opens to its environments,
  and an environment to its folders. The signed-in account and its plan are at the bottom.
- **List:** what is in the selected place. A vault section lists its items. An
  environment lists its secrets, grouped by folder, and a folder lists its own. A project
  lists **General** and a page for each environment. **View > Sort By** orders items and
  secrets by name or by date modified. Review always puts the earliest expiration first.
- **Detail:** the selected item's reference, expiration, modified date, links to project
  environments and field names. For a secret: its value behind **Show**, scope, type,
  modified date, last editor, rotation state and history. General has the project's ID,
  what every member of its organization may do, and the secrets that are due for rotation.
  An environment's page has its rotation policy.

**+** in the toolbar adds an item, a secret or an environment, whichever the list shows.
**File** has the same command, and New Folder, New Environment and New Project. Everything
else you can do with a project, an environment, a folder or a secret is in the **Project**
and **Secret** menus and in the context menus. A command that your role, your plan or the
project's state rules out is disabled in the menu bar. Under a read-only project's list,
one line says why it is read-only.

The app opens this window when it starts, unless macOS started it as a login item.
It is in the Dock while the main window or the Settings window is open, and only in
the menu bar when both are closed. Closing a window doesn't quit the app or lock it.
To bring the main window back, open the app again, click its Dock icon if it
has one, or press **⌘O** in the palette. The palette opens from the menu bar icon or
with the global shortcut. It finds vault items only.

After an unlock the vault's list, the projects and the account load side by side. The
first time a trusted file is used in a run of the app, the vault's list runs alone and
the other two wait for its answer, because macOS can ask about the CLI's keychain item
and would ask for each command.

## Review expirations

Select **Review** or press **⌘5** to see expired items, credentials due in
the next 30 days and unreadable certificates. The number beside it counts
the whole vault. Search still applies, and so do the palette's kind filters. The
list uses the earliest expiration reported by the CLI, including certificates in a
chain. Undated items aren't counted. Time labels update locally every minute; use
**⌘R** to reload changed items.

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
closing the request's window refuse it. Up to four requests wait in line.

If the app isn't running, or its socket isn't available, the CLI falls back to
its macOS dialog or controlling-terminal prompt. The approval mode stays fixed
by the MCP server's startup flags; nothing in a tool call can change it or
answer the prompt. The app listens while it is running, also when its windows
are closed.

## Keyboard

| Where          | Keys               | Action                                                    |
| -------------- | ------------------ | --------------------------------------------------------- |
| Anywhere       | ⌃⌥R (configurable) | Toggle the command palette                                |
| Window         | ⌘1 … ⌘5            | All Items, API Keys, Logins, Secrets, Review              |
| Window         | ⌘F                 | Search the list                                           |
| Window         | ⌘N                 | New credential, secret or environment, as the list shows  |
| Window         | ⇧⌘N, ⌥⌘N           | New folder, new environment                               |
| Window         | ⌘R                 | Reload                                                    |
| Window         | ⌘L                 | Lock, or unlock when locked                               |
| Window         | ⌃⌘S                | Hide or show the sidebar                                  |
| Window         | ⌘0, ⌘W             | Show the main window, close the window                    |
| Window         | esc                | Close a version's value or a notice, clear the search     |
| Vault list     | ↩, ⇧⌘C             | Copy the selected item's reference ID                     |
| Secrets list   | space, ⌘Y          | Show or hide the selected secret's value                  |
| Secrets list   | ↩, ⇧⌘C             | Copy its value                                            |
| Secrets list   | ⌥⇧⌘C               | Copy it as `KEY=value`                                    |
| Secrets list   | ⌘E, ⌘⌫             | Edit the value, delete the secret                         |
| Secrets list   | ⌘Z                 | Undo the delete                                           |
| Project's list | ↩                  | Show the selected environment's secrets                   |
| Palette        | type, ↑ ↓          | Filter and move the selection                             |
| Palette        | ↩, ⇧⌘C             | Copy the selected item's reference ID                     |
| Palette        | ⌘1 … ⌘4            | All / API / Login / Secret filter                         |
| Palette        | ⌘5                 | Toggle expiration review                                  |
| Palette        | ⌘N, ⌘R, ⌘L         | New credential, reload, lock                              |
| Palette        | ⌘O                 | Open the main window                                      |
| Palette        | esc                | Clear query, clear filter, then close                     |
| New credential | ⌘G, ⌘↩, esc        | Generate, save, cancel                                    |
| Secret's sheet | ⌘↩, esc            | Save, cancel                                              |
| Other sheets   | ↩, esc             | Confirm, cancel                                           |
| Everywhere     | ⌘, and ⌘Q          | Settings, quit                                            |

The window's ⌘ shortcuts are in the app's menus. A double-click on a row does what **↩**
does. In the value field of a secret's sheet **↩** adds a line. When the app is locked,
can't load or isn't set up yet, **↩** runs the one action on screen, in the window and
in the palette.

## Security model

- **Trusted executable only.** The CLI is run from a user-configured absolute
  path. PATH, the working directory, `~`, `.`/`..` and relative paths are never
  used. The file must be a regular, executable, non-setuid file owned by you or
  root, and neither it nor any parent directory may be writable by other users
  (group write is allowed only for wheel/admin). It is pinned by resolved path
  and SHA-256 and re-verified before every command. A CLI update therefore asks
  you to trust it again.
- **No shell.** `Process` is launched directly with one of the argument arrays under
  [Commands the app runs](#commands-the-app-runs), working directory `/`, and stdin set
  to `/dev/null` unless a payload is sent. **A value is never an argument.** The variable
  parts are IDs, names, keys, scopes, access levels, version numbers and numbers of days,
  and each is checked before anything starts. An ID must match `[A-Za-z0-9_-]{1,128}`. A
  name or key can't be empty, have control characters or be longer than 1,024 bytes. A key
  that the app writes a value to has only letters, digits and underscores, at most 100, and
  no digit at its start. In project commands an ID, a name or a key follows `=` or `--`, so
  it is never read as an option. `vault show` has no `--`, so an ID that starts with `-` is
  refused there.
- **Older CLIs.** When a CLI answers that it doesn't know `--with-expiry`, `--details`,
  `--create-only`, `--version` or `--audit`, the app runs the command again without that
  option. Any other failure is shown and not tried again.
- **Sanitized environment.** Built from scratch: `HOME`/`USER` from the
  password database, a fixed `PATH` (the executable's directories plus system
  directories, skipping any that other users can write), `LANG`, `TERM=dumb`,
  `NO_COLOR`, and a validated `TMPDIR`. Tokens such as `RELIC_API_KEY`,
  `RELIC_SERVICE_TOKEN` or `DEV` are never inherited.
- **Bounded.** Every command has a time limit and an output limit, listed under
  [Commands the app runs](#commands-the-app-runs). stderr is limited to 64 KiB. A command
  that runs out of time gets SIGTERM, then SIGKILL. One that prints too much gets SIGKILL.
  The decoders read only the documented keys, cap the number of rows, and replace control
  and bidirectional-override characters in the names on screen. A row that breaks a rule is
  left out, and the window says how many items, places, secrets or versions are missing. A
  list of secrets, a value or a history that names another environment or key than the one
  asked for is refused.
- **Item detail.** Selecting an item in the main window runs `vault show`, unless
  that revision is already loaded. The CLI decrypts the item in its own process and
  prints field names and links, not values.
  The app keeps them in memory until the vault locks.
- **Stored values.** No list holds a value. The app reads one only for a Show or a Copy,
  with `relic secrets get`, or with `relic history --reveal` for an earlier version. The
  CLI decrypts it in its own process and prints it to a pipe. The app never puts a value,
  stored or new, in the environment, logs, notifications, files or `UserDefaults`.
  - Show and Copy call LocalAuthentication (`deviceOwnerAuthentication`) every time, each
    with a new context, also while the app is unlocked and when unlocking doesn't need
    authentication. Only copying a value that is on screen doesn't ask again. On a Mac
    without Touch ID and without a login password, values can't be shown or copied.
  - One value is shown at a time. It hides after 30 seconds, when you select another secret
    or place, when its row leaves the list, when a change starts, when the main window
    closes and when the app locks. It can't be selected as text.
  - A CLI with `history --reveal --version` prints only the version that was asked for. An
    older one prints the values of all versions in one call, and the app keeps the one that
    was asked for.
  - The app refuses to read a value in an environment that the CLI reports as protected,
    and in an archived project, before it asks for Touch ID.
  - Reads are recorded in the project's activity log with a CLI that has `--audit`. The
    entry has the secret's name and never its value. If such a read can't be recorded, it
    fails and no value is shown. With an older CLI the app reads without a record.
- **New values.** New Credential uses `SecureField`s with an explicit show toggle. New
  Secret and Edit Value use the app's own text view, because a secure field has one line.
  It draws a bullet for every character until you press the eye. While it hides the text,
  nothing can be copied, cut or dragged out of it, VoiceOver gets bullets, and secure
  keyboard entry is on while it has the keyboard. Hidden or shown, it has no spelling
  check, completion, Writing Tools, Services or undo. Edit Value doesn't load the stored
  value. A value is sent only over stdin: as a JSON document for a vault item, as the bare
  value for a secret. Drafts are wiped on save, cancel, kind change, leaving the form and
  lock. A scope change alone sends no value.
- **CLI messages.** Error text from the CLI is stripped of terminal escapes, has the
  submitted values and long token-like strings redacted, and is truncated.
- **Clipboard.** The app never reads the clipboard.
  - A secret's value is marked `org.nspasteboard.ConcealedType` and written for this Mac
    only, so Universal Clipboard doesn't offer it to other devices. After 30 seconds, and
    at once when the app locks or quits, the app clears the clipboard if its change count
    is still the one of that copy.
  - An item's reference ID is marked `org.nspasteboard.TransientType` so clipboard
    managers can skip it. A secret's key and a project's ID are copied as plain text.
  - With **Clear the clipboard after saving a pasted value** on, the app notes the change
    count when you paste into a value field, and clears the clipboard after the save if the
    count is unchanged. The setting is off by default.
- **Lock.** Unlock requires LocalAuthentication (`deviceOwnerAuthentication`:
  Touch ID or login password) unless you turn that off, and turning it off
  needs authentication too. The app locks after inactivity (1, 5, 15 or 60
  minutes; default 5), when the Mac or its display sleeps, the screen locks, the screen
  saver starts, the session switches, or when the CLI path or the authentication
  setting changes. Locking clears all names and metadata, a shown value, drafts and the
  undo of a delete, and drops a Show or Copy that is still waiting. Closing a window
  doesn't lock. When the CLI is signed out, can't open your keys or isn't the trusted file
  any more, the app clears the same things.
- **Global shortcut** uses Carbon `RegisterEventHotKey`, which needs no
  Accessibility permission and observes no other keystrokes.
- **Agent approvals.** The listener creates `~/.config/relic/desktop` with mode
  `0700`, binds `approval.sock` (`0600`) there, and writes a random per-launch
  token to `token` (`0600`). The CLI sends the token with each request; the app
  signs every decision with HMAC-SHA256 over the request ID and decision, so a
  process that only knows the socket path can't approve anything. Requests are
  size- and field-bounded, and untrusted text is escaped so control, bidi and
  zero-width characters stay visible. A request has no secret values, and the app
  doesn't fetch them for it; key names come from a names-only lookup. Approval always
  calls LocalAuthentication (`deviceOwnerAuthentication`), even when unlocking
  doesn't need it. As with the rest of the app, this
  is a UI gate: any process already running as your user could read the token
  file or replace the socket. It protects the decision from the agent, not from
  malware running as you. Approval is not a sandbox.
- **Updates.** Release builds check the Sparkle feed at
  `https://raw.githubusercontent.com/heycupola/relic/desktop-appcast/appcast.xml`.
  The app requires a signed feed and signed release notes, verifies every
  update archive's EdDSA signature before extracting it, and Sparkle checks the
  new app's code signature before installing. Check for updates by hand
  in the app menu, or turn automatic checks off in Settings. Preview and `swift run`
  builds don't enable the updater.
- **Persistence.** Only preferences are saved (suite `com.relic.desktop`): the
  trusted file's path, hash and size, the authentication and auto-lock settings, the
  shortcut, the clipboard option, the sort orders of items and of secrets, the selected
  place, the open rows and the open or closed sections of the sidebar, the main window's
  size and position, and Sparkle's update preferences. What is saved about projects,
  environments, folders and organizations is their IDs, never a name, a key or a value.

### Commands the app runs

`<secret>` stands for `--project=<id> --environment=<name>`, then `--folder=<name>` for a
secret in a folder. Parts in brackets are there only when they apply.

| Arguments | Time | stdout |
| --- | --- | --- |
| `vault list --json --with-expiry` | 20 s | 8 MiB |
| `vault show <id> --json` | 20 s | 256 KiB |
| `vault add --stdin --json` | 45 s | 64 KiB |
| `whoami --json` | 45 s | 64 KiB |
| `org list --json` | 45 s | 1 MiB |
| `projects --json` | 180 s | 8 MiB |
| `projects --json --project=<id>` | 105 s | 8 MiB |
| `secrets --json --details --project=<id> --environment=<name>` | 75 s | 4 MiB |
| `rotation status --json --project=<id>` | 45 s | 32 MiB |
| `history --json <secret> -- <key>` | 45 s | 256 KiB |
| `secrets get --json --audit <secret> -- <key>` | 165 s | 1 MiB |
| `history --json --reveal --yes --version=<n> --audit <secret> -- <key>` | 105 s | 8 MiB |
| `secrets set --json [--create-only] <secret> [--scope=<scope>] -- <key>` | 195 s | 64 KiB |
| `secrets scope --json <secret> -- <key> <scope>` | 105 s | 64 KiB |
| `secrets delete --json --yes <secret> -- <key>` | 105 s | 64 KiB |
| `rollback --json --yes --to=<n> <secret> -- <key>` | 75 s | 64 KiB |
| `rotation set --json --every=<days> <secret> [-- <key>]` | 105 s | 64 KiB |
| `rotation clear --json <secret> [-- <key>]` | 105 s | 64 KiB |
| `environment create --json --project=<id> -- <name>` | 45 s | 64 KiB |
| `environment rename --json --project=<id> -- <id> <name>` | 75 s | 64 KiB |
| `environment delete --json --yes --project=<id> -- <id>` | 75 s | 64 KiB |
| `folder create --json --project=<id> --environment=<id> -- <name>` | 75 s | 64 KiB |
| `folder rename --json --project=<id> --environment=<id> -- <id> <name>` | 105 s | 64 KiB |
| `folder delete --json --yes --project=<id> --environment=<id> -- <id>` | 105 s | 64 KiB |
| `project create --json [--yes] [--org=<id> --access=<level>] -- <name>` | 105 s | 64 KiB |
| `project rename --json -- <id> <name>` | 105 s | 64 KiB |
| `project access --json -- <id> <level>` | 105 s | 64 KiB |
| `project archive --json --yes -- <id>` | 105 s | 64 KiB |
| `project unarchive --json [--yes] -- <id>` | 105 s | 64 KiB |
| `project move --json --yes --org=<id> --access=<level> -- <id>` | 135 s | 64 KiB |

`secrets set` and `vault add` are the only commands with a payload on stdin. A new secret
is sent with `--create-only`; one that replaces a value is sent without it. `project create`
and `project unarchive` get `--yes` only after you confirmed the price that the CLI named.

## Limits and caveats

- LocalAuthentication is a UI gate, not encryption. Anything that can already
  run the CLI as your user can read the same metadata, and run `relic secrets get`,
  without this app.
- Swift `String`s can't be reliably zeroed. Values are dropped as soon as
  possible, and the app overwrites the stdin buffer and the output of a command
  that printed a value after use, but copies may remain in process memory until
  it's reused.
- A shown value is on the screen and in the accessibility tree. Screen recording, screen
  sharing and assistive software can read it. The same goes for a value you type while the
  eye is on. You can then also copy it out of the field, and that copy isn't marked or
  cleared.
- A clipboard manager that ignores the `ConcealedType` mark can keep a copied value.
- Closing the main window doesn't stop a Copy that you already asked for. A lock drops its
  answer, but doesn't stop the CLI: a command that was started runs on to its end or its
  time limit.
- CLI 0.16.1 doesn't report protected environments, so the app finds out only after Touch ID.
  The current value is then refused. An earlier version is refused too, unless you have an
  active access grant for it.
- With CLI 0.16.1 a new secret replaces one of the same name that somebody added after the
  list was loaded. The app says so, and the other value stays in the history.
- When the CLI doesn't confirm a change, for example because it ran out of time, the change
  may have been made. The app reloads the list and asks you to check it.
- The executable is checked, then run. A race between those steps (TOCTOU) is
  narrowed by re-verifying before every command but not eliminated. If the CLI
  is a script (`#!/usr/bin/env bun`), its interpreter is found on the
  sanitized PATH but isn't hash-pinned.
- The app can't answer interactive CLI prompts. If the CLI needs a login or a
  password, it fails fast and the app shows "Signed out", "The CLI is locked",
  "Stored password doesn't work" or "No encryption keys" with the next step.
  Classification uses the code of the `--json` error envelope
  (`{"error":{"code","message"}}` on stdout) when it is a known one, and otherwise
  matches the wording.
- The copied reference is the item `id`, for use with `relic vault show|link|reveal <id>`
  in Terminal. No field of a vault item can be revealed or copied from this app.
- Only `api`, `login` and `secret` items can be created. No vault item can be edited or
  deleted here.
- Grandchild processes that keep the pipes open aren't killed. The app stops
  waiting after a grace period.
- Release builds are Developer ID signed and notarized; `swift run` and preview
  builds are ad-hoc signed and don't update. The app doesn't add itself as a login
  item. If you add it in System Settings, it starts in the menu bar only.
  `swift run` shows "RelicDesktop" in the Touch ID prompt; the bundled app shows "Relic Desktop".

## Manual device checks

Run these against a disposable test account with synthetic credentials only.

App and vault: each setup error in the window and in Settings (relative path, directory,
world-writable file);
locked → cancel Touch ID → still locked (the palette says why); unlock → loading → empty state;
add API, login and secret (with generate and reveal); search ranking, arrow keys,
↩ copy reference; auto-lock timer and screen-lock lock; signed-out CLI; CLI
replaced after trust → "needs review"; item detail (loading, links, failed, then
retry); Dock icon with the main window, the Settings window, both and neither open;
reopening from the Dock; starting as a login item; window size and position after a
restart; the violet accent in light and dark with the system accent on Multicolor
and on another color; VoiceOver labels and announcements across these states.

Projects: no project, one, many, archived and shared; projects that don't load; a project,
an environment and a folder opened, closed and selected with the mouse and the arrow keys;
the selected place and the open rows after a restart and after a lock; one keychain prompt
at most on the first unlock with a new CLI; new, rename and delete for an environment and a
folder; new project with a price; rename, archive, unarchive, move and access; a rotation
policy on a secret and on an environment; delete a secret, undo it, and no undo after a
lock; the same window with CLI 0.16.1 and with a newer CLI.

Stored values: Show and the countdown; each way a value hides (30 seconds, **Hide**, another
secret, another place, search, a change, closing the window, lock); Copy of a hidden and of a
shown value; `KEY=value`; the clipboard after 30 seconds, after another copy, after a lock
and after quitting; no copy on another device; a cancelled and a failed prompt; the prompt
with the unlock setting off; a Mac without Touch ID; a protected environment; an earlier
version; the read in the activity log.

Value field: hidden, shown, pasted, several lines, 10,000 characters, an input method,
VoiceOver; Copy and Cut off while it hides; secure keyboard entry on with the keyboard and
off again after the eye, another field, another app, save, cancel and lock; the clipboard
option after a paste, and after another copy between the paste and the save.
