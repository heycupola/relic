# Relic Desktop (macOS)

A native client for the Relic CLI: the personal vault (see
`docs/credential-workflows.md` §5) and your projects, with a main window, a menu bar
item and a command palette. It lists names and metadata, and shows or copies one stored
value at a time, a project secret or a field of a vault item, after Touch ID or the login
password. It creates and edits every kind of vault item that the CLI has: API keys, logins,
databases, SSH keys, certificates, files, secure notes and secrets. It signs the CLI in and
unlocks it, and manages a project's collaborators, service accounts and protected
environments. New values go to the CLI over stdin, and New Credential can generate one with
the system CSPRNG. The app has no second key store and makes no network
requests for vault or project data; release builds only contact the Sparkle update feed.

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
- Links and field names in the main window need `relic vault show --json`.
- Projects, their collaborators, **Timeline…**, **Compare…** and the list of previews work with CLI
  0.16.1. These parts need CLI 0.17.0 or newer:
  - restoring a version, and undoing a delete
  - setting or removing a rotation policy
  - unarchiving a project
  - changing a secret's scope without entering its value again
  - recording reads in the project's activity log
  - a secret's type, also for a new secret, its modified date and last editor, and sorting
    secrets by date
  - the signed-in account and its plan in the sidebar, and what the plan includes
  - the lock on a protected environment, an environment's rotation policy, and
    **Every member** on a project's page
  - unlocking the CLI with the master password
  - service accounts
  - protecting an environment, and its requests and grants
  - showing or copying a field of a vault item
  - editing or deleting a vault item, and removing a link
  - importing and exporting a file
  - sharing an environment, and refreshing, revoking or leaving a share. The list of shares and
    your own key work with CLI 0.16.1.
  - creating and deleting a preview
- These parts need CLI 0.18.0 or newer:
  - signing in, and creating an account's first master password
  - the fingerprint of a new collaborator's key
  - the CLI's own check of the app's question before a collaborator is added, a protection
    is removed or overridden, or a vault field is linked (see [Security model](#security-model))
  - the telemetry switch in Settings
- The CLI's own check of the app's question before a waiting member gets the project key needs
  a CLI newer than 0.18.0. **Give Access** works with older ones too.
- **Allowed Emails…** needs a CLI newer than 0.18.0.
- Unlocking with another device or a recovery code, setting a new master password without the
  old one, the recovery code and approving another device need a CLI that has `relic unlock`,
  `relic recovery` and `relic device`.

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
5. If the CLI is signed out, click **Sign In**. The window shows a code and opens Relic's
   page in your browser. Check that the page shows the same code, then approve there.
6. If the CLI is locked on this Mac, enter your master password and click **Unlock**, or choose
   **Use Another Device or Browser** or **Use a Recovery Code**. A new account creates its
   master password here, and then its recovery code.

To use another file later, open Settings (**⌘,**).

## Session

The CLI holds the session, the master password and the key that unlocks this Mac. The app starts
its commands and stores none of them.

- **Sign In** runs `relic login --json`. **Cancel**, a lock and quitting end the wait.
- **Unlock** gives the master password to `relic password unlock`, which checks it and
  stores it, as it does in Terminal.
- **Use Another Device or Browser** runs `relic unlock --device`. The window shows a code and
  opens Relic's page, which approves this Mac if Relic is unlocked in your browser. On another
  device, `relic device approve` or **Approve Another Device…** takes the code. **Cancel**, a lock
  and quitting withdraw the request.
- **Use a Recovery Code** unlocks the CLI with the code, then asks for a new master password.
- **Change Master Password…** needs the current password, the recovery code, or only this Mac:
  while the CLI is unlocked here, Touch ID or your login password is enough to set a new one.
- **Recovery Code…** creates the code or replaces it, and shows it once with **Copy**,
  **Save…** and **Print…**. Settings says whether there is one, and can check and remove it.
- **Approve Another Device…** takes the code that a waiting device or browser shows, names the
  device, and gives it your key after Touch ID or your login password. **Deny** refuses a waiting
  device and asks nothing.
- These three, **Allowed Emails…**, **Environment Shares…** and **Sign Out…** are in the
  **Relic Desktop** menu and in the menu of the account at the bottom of the sidebar.
  Signing out signs `relic` out in Terminal too.

With a CLI that lacks one of these commands, the window names the command to run in Terminal
and has **Reload**.

## Windows, Dock and menu bar

The main window has three columns:

- **Sidebar:** the vault, then your projects. **Vault** has All Items, Review and one
  row per kind. API Keys, Logins and Secrets are always there. Other kinds appear when
  an item uses them. Projects are grouped into **Projects**, one section per
  organization, **Shared with Me** and **Archived**. A project opens to its environments,
  and an environment to its folders. The signed-in account and its plan are at the bottom.
- **List:** what is in the selected place. A vault section lists its items. An
  environment lists its secrets, grouped by folder, and a folder lists its own. A project
  lists **General** and a page for each environment, and for a person who manages it
  **Collaborators** and **Service Accounts**. **View > Sort By** orders items and
  secrets by name or by date modified. Review always puts the earliest expiration first.
- **Detail:** the selected item's reference, expiration, modified date, links to project
  environments and fields, each behind **Show**. For a secret: its value behind **Show**,
  scope, type, modified date, last editor, rotation state and history. General has the
  project's ID, what every member of its organization may do, and the secrets that are due
  for rotation. An environment's page has its rotation policy and its protection, and for a
  protected environment the requests that wait and the grants that run.

**+** in the toolbar adds an item, a secret or an environment, whichever the list shows.
**File** has the same command, and New Folder, New Environment and New Project. Everything
else you can do with the selected vault item, project, environment, folder or secret is in
the **Vault**, **Project** and **Secret** menus and in the context menus. What belongs to
one row of a page has its buttons in that row: a person's role, a request, a grant, a
service account, a link and a field. A command that your role, your plan or the project's
state rules out is disabled in the menu bar. Under a read-only project's list, one line
says why it is read-only.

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

## Add and edit vault items

**New Credential** (**⌘N** in the vault, or in the palette) has every kind of the CLI under
**Kind**, with all of its fields. It opens on the kind of the selected section. A form with more
rows than fit scrolls, and the buttons stay in place.

- **Generate** makes a password for a login or a database, and a value for an API key or a secret.
- A private key, a certificate, a note and the content of a file have several lines. **↩** adds a
  line there, and **⌘↩** saves.
- **Choose File…** fills a file item from a UTF-8 text file of at most 64 KiB: its name, and its
  content, which stays hidden. It is in the main window only, because the palette closes when
  another window takes the keyboard. Paste the content there.
- A database needs a connection URL or a host. Files and secure notes have no expiration.
- A field of one line holds 8 KiB, one of several lines 64 KiB, and all fields of an item 128 KiB.

**Vault > Edit…** has the same rows, empty. Only what you type is changed. **Remove** beside an
optional field that the item has takes it away with **Save**, and **Keep** takes that back. The
buttons are there once the item's page has loaded its fields. A field that is linked to an
environment has to be unlinked first.

## Import and export

**Import…** and **Export…** are in the **File** menu, for the environment or the folder that
the window shows, and in the context menu of an environment and of a folder.

- **Import…** takes a `.env` or a JSON file. The sheet lists what is new, what exists with
  another value and what can't be read, and asks once what to do with the secrets that exist:
  keep or replace. A replaced value stays in the history. Nothing is written before **Import**.
- **Export…** asks where to save and in which format, then for Touch ID or the login password.
  The CLI writes the file, which isn't encrypted and is readable only by your account
  (mode `0600`). An environment is exported with its folders, a protected one without them.
  The app says when a `.env` file has a key more than once because folders share it.

## Timeline

**Timeline…** compares the secrets of one place with an earlier time and can bring some of them
back. It is in the context menu of an environment and of a folder, under **More** on an
environment's page, and as **Environment Timeline…** and **Folder Timeline…** in the **Project**
menu.

- The environment's timeline has the secrets outside of folders. Each folder has its own.
- The sheet starts with the time 24 hours ago. It lists what changed since the time you choose:
  names, and the version that was current then. It shows no value.
- Tick secrets and click **Restore** to bring them back as they were, up to 100 at once. All of
  them come back or none. The values that are replaced stay in each secret's history.
- A restore never deletes a secret, never gives one its old name back and never changes a scope.
  When the history can't tell how a secret was, choose a version in its own **History**.
- Everybody who can read the project can compare. Only a person who can change it can restore.

## Compare environments

**Compare…** lists the secret names that only one of two environments of a project has. It is in
the context menu of an environment, under **More** on its page, and as **Compare Environment…** in
the **Project** menu, in a project with more than one environment.

- Choose the other environment next to **Compare with**. Both lists are loaded again each time.
- Only names are compared, as `relic check --compare` does. No value is read, so nothing asks for
  Touch ID, and a protected environment can be compared.
- A secret in a folder is compared with the folder of the same name in the other environment, and
  its row ends with the folder's name. Two names are the same folder when `--folder` in the CLI
  finds one by the other: `API Keys` and `api-keys` are.
- Everybody who can read the project can compare.

## Run in Terminal

The app doesn't run your own programs. It copies the start of the CLI's command for that, with the
IDs and the names filled in. No copy asks for Touch ID, because a command holds no value.

- **Copy Run Command** copies `relic run -p <id> -e <environment> -- `. Type your own command after
  the two dashes. **Copy Shell Command** copies `relic shell` for the same place. Both are in the
  **File** menu, in the context menu of an environment and of a folder, and under **More** on an
  environment's page. An environment's command gets the secrets outside of folders, and a folder's
  has `-f <folder>` and gets that folder's.
- **Copy Connect Command** copies `relic connect <id>` for a database or an SSH item of the vault. It
  is in the item's context menu, under **More** on its page and in the **Vault** menu.
- A plain name goes in as it is: the letters A to Z, digits, `_`, `.` and `-`, at most 128, with a
  letter, a digit or `_` at its start. Any other name goes between single quotes, as in
  `--environment='Production EU'`.
- There is no command for a name that has a single quote, a backslash, an exclamation mark, or a
  character that is neither the usual space nor a letter, a mark, a number, punctuation or a
  symbol, such as a tab or a zero-width character. The same goes for a name that starts or ends
  with a space or is longer than 255 bytes, and for an archived project. The entry is then left
  out, and disabled in the menu bar.
- In a protected environment `relic run` and `relic shell` work while one of your grants covers
  every secret that the command gets. **Request Access…** asks for such a grant with **All secrets
  in …** under **Keys**.

## Previews

A preview is your own name for a few live secrets of a development environment. It expires, and
only you can run with it. It holds the names of the secrets and no value.

- **Previews…** is in the context menu of a project, under **More** on its page and in the
  **Project** menu, for a project that you own. An admin of its organization has no previews in it.
- **New Preview…** takes a name, a place, a time from 30 minutes to 7 days, and 1 to 50 secrets. The
  place is an environment named `dev`, `development` or `local` that isn't protected, or one of its
  folders. A name has at most 40 lowercase letters, digits and hyphens. A project can have 10
  previews and an account 25.
- The form leaves out secrets that a preview can't hold, such as `PATH` or a name that starts with
  `RELIC_`, and says how many there are.
- **Copy Run Command** copies `relic env run <name> -p <id> -- `. Type your own command after the two
  dashes. The app never runs with a preview.
- **Delete…** takes the name away. A command that already runs with it keeps its secrets.

## Environment shares

A share is a read-only, encrypted copy of one environment's values for one other account. It
gives no access to the project.

- **Share…** is in the context menu of an environment and under **More** on its page, and
  **Share Environment…** in the **Project** menu, for a project that you own. An admin of its
  organization can't share, and a protected environment can't be shared. The sheet takes an
  email, then shows the account, the number of secrets and the fingerprint of the key that they
  are encrypted for. Compare it with the one under **Your Key** on the other person's Mac, then
  click **Share**.
- **Environment Shares…** in the account's menu shows your own key and lists the shares in both
  directions. **Refresh…** sends the current values of a share that you made, after the same
  check of the key. **Revoke…** ends it, and **Leave…** ends one that you got.
- A received share can't be read in the app, because no command prints one. **Copy Command**
  copies the start of `relic env use` for Terminal.
- The list names projects and environments and has no ID of them, so no project's page shows
  its shares. After a secret of the environment changes, a share stops working until it is
  refreshed. The CLI doesn't say which share that is, so the sheet says it in one sentence
  under the list.

## People and access

A project that you manage lists **Collaborators** and **Service Accounts**.

- **Collaborators.** **Add…** takes an email and, in an organization's project, a role. The
  sheet then shows who gets the project key: the account's email and, with a CLI that
  reports it, the fingerprint of its public key. Compare the fingerprint with the one under
  **Your Key** in that person's **Environment Shares…**, which `relic env shares` prints too,
  then click **Add**. **Remove…** replaces the
  project key and encrypts every secret and its history again on this Mac, which can take
  minutes. An organization's project also lists the members who wait for the project key,
  with **Give Access**, and a key that has to be rotated after a member left.
- **Service Accounts.** **New…** creates a token for CI. It can be tied to the pipelines of
  one GitHub or GitLab repository. The sheet shows the token once. **Revoke…** ends it.
- **Protected environments.** An environment's page has **Protect…** or **Unprotect…**. In a
  protected environment a secret has **Request Access…** or **Override…** in the place of
  **Show** until a grant covers it. The page lists the requests that wait, with **Approve…**
  and **Deny**, and the grants that run, with **Revoke…**.

An organization's project that you may use, but whose key nobody has given you yet, is in the
sidebar under the organization's other projects, dimmed and marked **waiting**. It opens nothing.
Someone who manages it gives you the key with **Give Access**, and after a reload it is a project
like the others. A section shows 8 of them, then how many more there are. If the app can't find out
which projects wait, it shows none and says nothing.

[Security model](#security-model) says which of these steps ask for Touch ID or the login
password.

## Review expirations

Select **Review** or press **⌘5** to see expired items, credentials due in
the next 30 days and unreadable certificates. The number beside it counts
the whole vault. Search still applies, and so do the palette's kind filters. The
list uses the earliest expiration reported by the CLI, including certificates in a
chain. Undated items aren't counted. Time labels update locally every minute; use
**⌘R** to reload changed items.

Select **Set expiration** when adding an item. The app converts your local time
to UTC and sends it with the other fields in a single encrypted-vault write.
To change the date of an existing item, click **Change…** in its **Expires** row or choose
**Vault > Expiration…**. A local expiry does not revoke a provider token.

## Approve agent commands

When the Relic CLI runs `relic mcp` (`--approval ask`, the default) or `--approval session`, each
command that needs secrets is sent to this app over a local Unix socket at
`~/.config/relic/desktop/approval.sock`. The app shows the exact command and
arguments, working directory, secret key names (never values), environment,
folder, scope, credential source and timeout. When the entry in `relic.toml` sets `lease` or
`output`, it shows those too. **Allow once** and **Allow for
session** require Touch ID or your login password every time; **Deny** and
closing the request's window refuse it. Up to four requests wait in line.

A job pass is one approval for several runs. The app shows every command with its keys, and the
time, the number of runs and what happens during sleep. **Approve pass** requires Touch ID or your
login password too. The CLI ends the pass, not the app: `relic agent end` does it at any time.

If the app isn't running, or its socket isn't available, the CLI falls back to
its macOS dialog or controlling-terminal prompt. The approval mode stays fixed
by the MCP server's startup flags; nothing in a tool call can change it or
answer the prompt. The app listens while it is running, also when its windows
are closed.

## What stays in Terminal

The app starts the CLI in `/` with an environment that it builds from scratch, and never starts a
program of yours. So it doesn't run these commands:

| Commands | Why |
| --- | --- |
| `relic run`, `shell`, `connect`, `env run`, `env use`, `access run` | They start your own program with the values in its environment. The app copies the command for all but `access run`. |
| `relic init`, `dev`, `check`, `profile`, `guard`, `scan logs`, `vault link --profile` | They work on files of the folder that you are in: a repository's `relic.toml`, `.env` templates, source and git hooks, or a log. What `relic check --compare` tells is in the app as **Compare…**. |
| `relic push`, `rotate`, `scan github`, and `import` from Doppler, Infisical, Vercel or 1Password | They use another platform's token from your shell, or its own command-line tool. Import from a file is in the app. |
| `relic access request` for a project that you aren't in | The app lists your own projects. The other project's ID comes from a repository's `relic.toml`, and the grant is used with `relic access run`. |
| `relic mcp` | A coding agent starts it. The app approves what the agent asks for. |
| `relic browser install`, `uninstall` | They set up the browser extension's native host, and have no `--json` output for the app to check. |
| `relic theme` | It sets the colors of the terminal UI. |
| `relic upgrade` | It replaces the executable that the app trusts, through Homebrew, npm, bun or the install script. |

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
| Vault list     | ⌘E, ⌘⌫             | Edit the item, delete it                                  |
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
| Item's form    | ⌘G, ⌘↩, esc        | Generate, save, cancel                                    |
| Secret's sheet | ⌘↩, esc            | Save, cancel                                              |
| Other sheets   | ↩, esc             | Confirm, cancel                                           |
| Everywhere     | ⌘, and ⌘Q          | Settings, quit                                            |

The window's ⌘ shortcuts are in the app's menus. A double-click on a row does what **↩**
does. In a field of several lines **↩** adds a line. When the app is locked,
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
  to `/dev/null` unless a payload is sent. **A value, a password and a token are never an
  argument.** The variable parts are IDs, names, keys, scopes, access levels, roles, version
  and revision numbers, numbers of days, durations, dates and times, emails, a reason, a
  repository's path and branch, the path of a file to import or export, and a list of up to
  100 keys to restore or 50 for a preview. Each is checked before anything starts. An ID must match
  `[A-Za-z0-9_-]{1,128}`. A name, a key or an email can't be empty, have control characters
  or be longer than 1,024 bytes. A key that the app writes a value to has only letters,
  digits and underscores, at most 100, and no digit at its start. A reason has at most 200
  characters. A file's path is absolute, with the same limits as a name. A variable part follows `=` or `--`, so it is never read as an option, and a
  vault item's ID that starts with `-` is refused. An email, a name, a reason and a path are
  arguments, so other processes of your user can see them while the command runs.
- **Older CLIs.** When a CLI answers that it doesn't know `--with-expiry`, `--details`,
  `--create-only`, `--version` or `--audit`, or `--json` on `logout`, the app runs the
  command again without that option. An option that decides what a command does is never
  left out: without `--merge`, `--if-revision`, `--type` or `--desktop` the command doesn't
  run, and the app says that it needs a newer CLI. Any other failure is shown and not tried
  again.
- **Sanitized environment.** Built from scratch: `HOME`/`USER` from the
  password database, a fixed `PATH` (the executable's directories plus system
  directories, skipping any that other users can write), `LANG`, `TERM=dumb`,
  `NO_COLOR`, `RELIC_TELEMETRY=false` and a validated `TMPDIR`. Tokens such as
  `RELIC_API_KEY`, `RELIC_SERVICE_TOKEN` or `DEV` are never inherited.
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
- **Stored values.** No list holds a value. The app reads one only for a Show or a Copy:
  with `relic secrets get`, with `relic history --reveal` for an earlier version, and with
  `relic vault reveal` for a field of a vault item. The CLI decrypts it in its own process
  and prints it to a pipe. The app never puts a value, stored or new, in the environment,
  logs, notifications, files or `UserDefaults`.
  - Show and Copy call LocalAuthentication (`deviceOwnerAuthentication`) every time, each
    with a new context, also while the app is unlocked and when unlocking doesn't need
    authentication. Only copying a value that is on screen doesn't ask again. On a Mac
    without Touch ID and without a login password, values can't be shown or copied.
  - One value is shown at a time, in the whole app. It hides after 30 seconds, when you
    select another secret, item or place, when its row leaves the list, when a change
    starts, when the main window closes and when the app locks. It can't be selected as text.
  - A CLI with `history --reveal --version` prints only the version that was asked for. An
    older one prints the values of all versions in one call, and the app keeps the one that
    was asked for.
  - In an environment that the CLI reports as protected, the app reads a value only while
    one of your grants covers the secret. Without one it refuses before it asks for Touch ID,
    as it does in an archived project. Relic's server picks the grant, counts each read and
    writes it to the action log. The app never sends `--grant`.
  - A vault field is read for the revision of the item that the window shows. If the item
    changed since then, the CLI refuses and the app loads the item again.
  - Reads are recorded in the project's activity log with a CLI that has `--audit`. The
    entry has the secret's name and never its value. If such a read can't be recorded, it
    fails and no value is shown. With an older CLI the app reads without a record.
- **Files.** The app opens one kind of file itself: the one that you choose for a file item. It
  reads it after **Choose File…** and never before, and stops one byte after the 64 KiB that an
  item holds. The text goes into the hidden editor, and the path isn't kept. The app writes no
  item's content to a file.
  The app never opens a file that it imports or exports. It passes the path, and the
  CLI reads or writes the file in its own process. For macOS that process belongs to the app,
  so macOS can ask in the app's name for access to a folder such as Documents, with the reason
  from `Info.plist`. After "Don't Allow" the app says where to change that.
  - Import runs the CLI with `--dry-run` for the sheet, which writes nothing and prints
    names and counts, and after **Import** with `--yes`. The dry run runs once more right
    before the write, and nothing is written if its plan is not the one in the sheet. The
    names come from the file, and in a broken file a part of a value can look like one. So
    they are only in the sheet, and never in a notice or a log.
  - Export always has `--output`, because without it the CLI prints the values. On success
    stdout has to be empty. Anything there is overwritten and the export counts as failed.
    The app deletes no file afterwards. Of the warning about repeated keys on stderr it takes
    only that there is one, never the keys.
- **Timeline.** The CLI compares and restores, and prints only names, statuses and version
  numbers. The app offers a secret only when its state at that time is known and its name means
  that one secret in `--restore`. A name with `,`, `*`, `@` or a space at its end or start doesn't,
  and the app never sends `KEY@<version>`. The CLI makes its own plan for a restore and can't
  know what you saw. So the app compares once more right before it, and restores nothing if the
  answer isn't the one in the sheet. The answer has no number for the current version. So when a
  secret that the list has as changed is changed once more in between, the app can't see it, and
  the restore replaces that newest value too. It stays in the history. After the restore the app
  checks that the CLI names the same secrets and versions. Anything else counts as an unknown
  outcome.
- **Compare.** The app loads the two lists with `relic secrets --json`, as it does for the window,
  and compares the names itself. It runs no other command for it, reads no value and writes nothing.
- **What asks.** Besides Show and Copy, the app calls LocalAuthentication
  (`deviceOwnerAuthentication`) before each of these: adding a collaborator (again when a
  price is confirmed), giving a waiting member the project key, approving an access request,
  removing an environment's protection, overriding a protection, creating a service account,
  linking a vault field to an environment, exporting an environment or a folder, sharing an
  environment, and refreshing a share. It asks on every run, with a new context, and
  remembers nothing. The setting for unlocking doesn't turn it off. The question is part of
  the change itself, so no screen can leave it out. What takes access away never asks:
  removing a collaborator, rotating a key, protecting an environment, denying a request,
  revoking a grant or a service account, removing a link, and revoking or leaving an
  environment share. A collaborator's role,
  **Every member** and moving a project to an organization change what people may do and
  don't ask either: none of them hands out the project key or a token. A member gets the
  key through Give Access, which asks. Allowing an email doesn't ask: it hands out no key, token
  or value and lowers no protection, and the CLI runs the same command for a script. A restore from
  the timeline doesn't ask, as an edit doesn't: it shows and hands out no value, and what it
  replaces stays in the history. Creating or deleting a preview doesn't ask: it holds no value, nobody
  else can use it, and only `relic env run` in your own Terminal reads the secrets.
- **The CLI checks the question.** `access approve`, `vault reveal`, `env share` and `env
  refresh`, and with CLI 0.18.0
  or newer also `member add`, `access unprotect`, `access override` and `vault link`, and with a
  CLI newer than 0.18.0 also `org approve` (**Give Access**), don't run for a script: with
  `--json` alone the CLI answers `approval_required`. The app runs them in two steps.
  - `--review` changes nothing and prints the action: who gets what, where and for how long.
    The app compares it with what you asked for and refuses any difference before it asks
    you. What a sheet shows of a request, of a new collaborator or of an environment share comes
    from this answer, and so do the email in Give Access's Touch ID sentence and the names in the
    one of a share. `vault reveal` has no review: its
    action is the item, the field and the revision on screen.
  - After Touch ID the app starts the command with `--desktop --stdin` and writes a ticket to
    its stdin: 32 random bytes, used once, for that action, that process ID and the
    command's time limit. The app keeps only the ticket's SHA-256, in memory.
  - The CLI builds the action again from the current state and sends it with the ticket to
    the approval socket, authenticated with the per-launch token. The app approves only if
    the ticket is known and unused, the socket's peer (`LOCAL_PEERPID`) is the process that
    it started, and the action equals the one you confirmed. It signs the answer with
    HMAC-SHA256 over the request ID, the action's SHA-256 and the decision.
  - A lock and quitting remove every ticket. A refused ticket never puts a question on
    screen. The app says that it and the CLI couldn't confirm the action, and nothing is done.
  - With a CLI that has no `--review` for one of the five newer commands, the app asks its
    own question and runs the command with `--json`, and `org approve` with `--yes` too. That
    gate is in the app only: the CLI runs the same command from a script. `env share` and `env
    refresh` have no such way: without a review the app says that the CLI needs an update.
- **New values.** In New Credential and Edit a secret of one line is a `SecureField` with an
  explicit show toggle. New Secret, Edit Value and the fields of several lines of a vault item
  use the app's own text view, because a secure field has one line. A public key, a certificate
  and its chain aren't secrets, so the view shows them. For everything else it draws a bullet
  for every character until you press the eye. While it hides the text, nothing can be copied,
  cut or dragged out of it, VoiceOver gets bullets, and secure keyboard entry is on while it
  has the keyboard. Hidden or shown, it has no spelling check, completion, Writing Tools,
  Services or undo. No form loads a stored value. A value is sent only over stdin: as a JSON
  document for a vault item, as the bare value for a secret. Drafts are wiped on save,
  cancel, kind change, leaving the form and lock. A scope change alone sends no value.
- **The master password.** The app takes it in a secure field in three places: to unlock the
  CLI, to create an account's first master password, and to change it. It goes to `relic
  password unlock`, `set`, `change` or `reset` as one JSON document on stdin. A reset with the key
  on this Mac asks for Touch ID or the login password every time, and its document has the
  ticket too. It is never in an
  argument, an environment variable, a file, a preference, a log, a notification or an error
  text. The field is cleared when its button is pressed, and the bytes that were written are
  overwritten. The app doesn't store the master password and never reads the copy that the
  CLI stores.
- **Sign-in and sign-out.** The app runs `relic login --json`, shows the code that the CLI
  prints, and opens the page that the CLI names only if it is an `https://withrelic.com`
  address without a user, a password or a port. Any other address fails the sign-in. The
  device code and the session stay in the CLI. **Cancel**, a lock, sleep and quitting end the
  CLI's wait. **Sign Out…** runs `relic logout`. The CLI forgets the session and its stored
  master password for this user of the Mac, in Terminal too. The app never sends
  `--clear-receipts`.
- **The recovery code.** Typing one follows the rules of the master password. A new one is made
  by the CLI after Touch ID or the login password, which an AI agent can't answer. It is shown
  once, held in memory only, and wiped when the sheet closes and when the app locks. **Copy**
  puts it on the clipboard as a concealed item for this Mac only, for 30 seconds. **Save…**
  writes it in plain text to the file you choose, which only your account on this Mac can read.
  **Print…** gives it to the system's print panel, so the printer and its queue get it. If a lock takes the code off
  the screen before you said that you saved it, Settings asks you to make another one.
- **Other devices.** The app shows the code of a device and never decides by its name, which the
  device chooses. The CLI computes the code from the key that the device asked with, and the app
  refuses a review with another code than the typed one. An approved device can read every
  secret. The key goes from CLI to CLI or browser, encrypted for that device. The app never has it.
- **Service account tokens.** A token is shown once, in the sheet that created it. It is held
  in memory only, is wiped when the sheet closes and when the app locks, and is written
  nowhere. The question comes before the account is created, so Show and Copy in that sheet
  don't ask again. A copy goes to the clipboard as a concealed item for this Mac only and is
  cleared after 30 seconds. Neither the app nor Relic can show a token again.
- **Collaborators.** To add a person, the CLI encrypts the project key for the public key
  that Relic's server returns for their email. With a CLI that has `member add --review`, the
  sheet shows that key's whole fingerprint before the question, and the ticket is for that
  key: if the server names another one by then, nothing is added. With an older CLI nothing
  shows a fingerprint, and the step trusts the server. **Give Access** shows no fingerprint. With
  a CLI that has `org approve --review`, its ticket is for the key that the server named in the
  review. To remove a person, the CLI replaces the project key and encrypts every secret and
  its history again on this Mac. The app never sends `--no-rotate`. A lock doesn't stop that
  command, and after Quit the CLI goes on without the app.
- **Environment shares.** The CLI decrypts the environment on this Mac and encrypts the copy
  with a new key for the recipient's public key. No value reaches the app: the commands print
  names, counts, emails and fingerprints. The command takes the environment's name, so the app
  refuses a review whose project ID or environment ID isn't the one you clicked. The sheet shows
  the whole fingerprint of the recipient's key before a share and before each refresh, because
  the account can have another key by then. The ticket is for that key, that revision and those
  secrets. If one of them is different at the time of the run, nothing is sent. Revoking removes
  the stored copy, and can't take back what the recipient already used.
- **Protected environments.** An override is sent with the reason you typed, and Relic
  emails it to every owner. The requests and grants are kept in memory and are gone after a
  lock.
- **Vault items and links.** The app never loads a stored field into a form. An edit sends
  only the fields that were typed, and `null` for the ones that you removed, with `--merge` and
  `--if-revision`, and never the form of the command that replaces every field. A link makes
  `relic run --personal` and `relic dev` hand a vault field to your own processes as an
  environment variable, with no further question. That is why the app asks before it creates
  one.
- **Commands for Terminal.** With a CLI that can't confirm with the app, approving a request
  and showing a vault field need a terminal. The Approve sheet then shows the command and
  copies it, and a field's row has **Copy Command** in the place of Show and Copy. A received
  environment share has it with every CLI: it copies `relic env use <id> -- `, and you type your
  own command after it. An environment, a folder and a database or SSH item have the commands
  under [Run in Terminal](#run-in-terminal), and a preview has the one under
  [Previews](#previews). The text has fixed words, IDs, a field name and the names of an
  environment, a folder and a preview, and no value. A name that isn't a plain word goes between
  single quotes and after `=`, so the shell reads it as text and the CLI doesn't read it as an
  option. A name that can't be written that way gets no command. The app never runs
  these commands, never starts Terminal and never types into another app.
- **Telemetry.** The app sends none. It starts the CLI with `RELIC_TELEMETRY=false`, so the
  CLI counts no command that the app runs. The switch in Settings is the CLI's own setting,
  for what you run in Terminal.
- **CLI messages.** Error text from the CLI is stripped of terminal escapes, has the
  submitted values and long token-like strings redacted, and is truncated.
- **Clipboard.** The app never reads the clipboard.
  - A secret's value is marked `org.nspasteboard.ConcealedType` and written for this Mac
    only, so Universal Clipboard doesn't offer it to other devices. After 30 seconds, and
    at once when the app locks or quits, the app clears the clipboard if its change count
    is still the one of that copy.
  - An item's reference ID is marked `org.nspasteboard.TransientType` so clipboard
    managers can skip it. A secret's key, a project's ID, your own key's
    fingerprint and a command for Terminal are copied as plain text.
  - With **Clear the clipboard after saving a pasted value** on, the app notes the change
    count when you paste into a value field, and clears the clipboard after the save if the
    count is unchanged. The setting is off by default.
- **Lock.** Unlock requires LocalAuthentication (`deviceOwnerAuthentication`:
  Touch ID or login password) unless you turn that off, and turning it off
  needs authentication too. The app locks after inactivity (1, 5, 15 or 60
  minutes; default 5), when the Mac or its display sleeps, the screen locks, the screen
  saver starts, the session switches, or when the CLI path or the authentication
  setting changes. Locking clears all names and metadata, a shown value, drafts, a typed
  password, a service account's token, every ticket and the undo of a delete. It drops a
  Show or Copy that is still waiting and ends a sign-in that waits. Of a removal or a key
  rotation that runs, the app keeps the project's ID and the share's ID, to say after the
  next unlock if it didn't finish. Closing a window doesn't lock. When the CLI is signed
  out, can't open your keys or isn't the trusted file any more, the app clears the same
  things.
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
  malware running as you. Approval is not a sandbox. The directory is fixed: the app
  doesn't read `RELIC_DESKTOP_APPROVAL_DIR`.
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
  environments, folders and organizations is their IDs, never a name, a key or a value. No
  email, reason, sign-in code, token, ticket or password is saved.

### Commands the app runs

`<secret>` stands for `--project=<id> --environment=<name>`, then `--folder=<name>` for a
secret in a folder. Parts in brackets are there only when they apply. `<consent>` stands for
`--review` in the first run and `--desktop --stdin` in the second, and for nothing with a CLI
that has neither.

Vault:

| Arguments | Time | stdout |
| --- | --- | --- |
| `vault list --json --with-expiry` | 20 s | 8 MiB |
| `vault show --json -- <id>` | 20 s | 256 KiB |
| `vault add --stdin --json` | 45 s | 64 KiB |
| `vault reveal --json --desktop --stdin -- <id> <field>` | 105 s | 1 MiB |
| `vault update --json --stdin --merge --if-revision=<n> -- <id>` | 135 s | 64 KiB |
| `vault delete --json --yes -- <id>` | 105 s | 64 KiB |
| `vault expiry --json --at=<time> -- <id>`, or `--clear` for `--at` | 135 s | 64 KiB |
| `vault link --json <consent> --as=<variable> --field=<field> --environment=<name> --project=<id> [--folder=<name>] [--override] -- <id>` | 255 s | 64 KiB |
| `vault unlink --json --as=<variable> --environment=<name> --field=<field> --project=<id> [--folder=<name>] [--profile=<name>] -- <id>` | 135 s | 64 KiB |

Session and account:

| Arguments | Time | stdout |
| --- | --- | --- |
| `whoami --json` | 45 s | 64 KiB |
| `login --json` | 45 min | 16 KiB |
| `logout --json` | 45 s | 64 KiB |
| `password unlock --stdin --json` | 45 s | 64 KiB |
| `password set --stdin --json` | 105 s | 64 KiB |
| `password change --stdin --json` | 75 s | 64 KiB |
| `password reset --json --review` | 45 s | 1 MiB |
| `password reset --json --desktop --stdin` | 135 s | 64 KiB |
| `password reset --recovery-code --stdin --json` | 135 s | 64 KiB |
| `unlock --device --no-open --json` | 45 min | 16 KiB |
| `unlock --recovery-code --stdin --json` | 75 s | 64 KiB |
| `recovery status --json` | 75 s | 64 KiB |
| `recovery create --json --review`, `recovery remove --json --review` | 105 s | 1 MiB |
| `recovery create --json --desktop --stdin`, `recovery remove --json --desktop --stdin` | 135 s | 64 KiB |
| `recovery check --stdin --json` | 75 s | 64 KiB |
| `device list --json` | 45 s | 64 KiB |
| `device approve --json --review -- <code>` | 105 s | 1 MiB |
| `device approve --json --desktop --stdin -- <code>` | 135 s | 64 KiB |
| `limits --json [--project=<id>]` | 135 s | 64 KiB |
| `telemetry status --json` | 15 s | 64 KiB |
| `telemetry enable --json`, `telemetry disable --json` | 15 s | 64 KiB |

Projects and secrets:

| Arguments | Time | stdout |
| --- | --- | --- |
| `org list --json` | 45 s | 1 MiB |
| `org projects --json --org=<id>` | 10 s | 1 MiB |
| `projects --json` | 180 s | 8 MiB |
| `projects --json --project=<id>` | 105 s | 8 MiB |
| `secrets --json --details --project=<id> --environment=<name>` | 75 s | 4 MiB |
| `rotation status --json --project=<id>` | 45 s | 32 MiB |
| `history --json <secret> -- <key>` | 45 s | 256 KiB |
| `secrets get --json --audit <secret> -- <key>` | 165 s | 1 MiB |
| `history --json --reveal --yes --version=<n> --audit <secret> -- <key>` | 105 s | 8 MiB |
| `secrets set --json [--create-only] <secret> [--scope=<scope>] [--type=<type>] -- <key>` | 195 s | 64 KiB |
| `secrets scope --json <secret> -- <key> <scope>` | 105 s | 64 KiB |
| `secrets delete --json --yes <secret> -- <key>` | 105 s | 64 KiB |
| `rollback --json --yes --to=<n> <secret> -- <key>` | 75 s | 64 KiB |
| `rotation set --json --every=<days> <secret> [-- <key>]` | 105 s | 64 KiB |
| `rotation clear --json <secret> [-- <key>]` | 105 s | 64 KiB |
| `import --json --dry-run --project=<id> --environment=<id> [--folder=<id>] -- <path>` | 165 s | 4 MiB |
| `import --json --yes [--overwrite \| --skip-existing] --project=<id> --environment=<id> [--folder=<id>] -- <path>` | 495 s | 4 MiB |
| `export [--json] --yes --project=<id> --environment=<id> [--folder=<id>] --output=<path>` | 135 s, and 30 s more for each folder in an environment | 64 KiB, must be empty |
| `timeline --json --project=<id> --environment=<name> [--folder=<name>] --at=<time>` | 105 s | 2 MiB |
| `timeline --json --yes --project=<id> --environment=<name> [--folder=<name>] --at=<time> --restore=<key>,<key>` | 135 s | 2 MiB |
| `env list --json --project=<id>` | 45 s | 1 MiB |
| `env create --json --project=<id> --from=<name> --keys=<key>,<key> --expires=<time> [--folder=<name>] -- <preview>` | 45 s | 64 KiB |
| `env delete --json --project=<id> -- <preview>` | 45 s | 64 KiB |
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

People:

| Arguments | Time | stdout |
| --- | --- | --- |
| `member list --json --project=<id>` | 45 s | 1 MiB |
| `member add --json <consent> [--yes] [--role=<role>] --project=<id> -- <email>` | 195 s | 64 KiB |
| `member role --json --project=<id> -- <share id> <role>` | 75 s | 64 KiB |
| `member remove --json --yes --project=<id> -- <share id>` | 600 s | 64 KiB |
| `member allowed --json` | 45 s | 1 MiB |
| `member allow --json -- <email>` | 45 s | 64 KiB |
| `member disallow --json -- <email>` | 45 s | 64 KiB |
| `env shares --json` | 135 s | 1 MiB |
| `env share --json --review --project=<id> --environment=<name> -- <email>` | 75 s | 1 MiB |
| `env share --json --desktop --stdin --project=<id> --environment=<name> -- <email>` | 135 s | 64 KiB |
| `env refresh --json --review -- <share id>` | 75 s | 1 MiB |
| `env refresh --json --desktop --stdin -- <share id>` | 135 s | 64 KiB |
| `env revoke --json --yes -- <share id>` | 45 s | 64 KiB |
| `org waiting --json --org=<id>` | 75 s | 1 MiB |
| `org rotations --json` | 45 s | 1 MiB |
| `org approve --json <consent> --org=<id> --project=<id> -- <email>`, with `--yes` in its place on a CLI that has neither | 135 s | 64 KiB |
| `org rotate --json --yes -- <id>` | 600 s | 64 KiB |

Protected environments:

| Arguments | Time | stdout |
| --- | --- | --- |
| `access list --json --project=<id>` | 75 s | 1 MiB |
| `access protect --json --project=<id> --environment=<name>` | 75 s | 64 KiB |
| `access unprotect --json <consent> --project=<id> --environment=<name>` | 75 s | 64 KiB |
| `access request --json <secret> --keys=<key> --duration=<time> [--reason=<text>]`, or `--all` for `--keys` | 75 s | 64 KiB |
| `access override --json <consent> <secret> --keys=<key> --duration=<time> --reason=<text>`, or `--all` for `--keys` | 75 s | 64 KiB |
| `access approve --json --review [--duration=<time>] -- <id>` | 195 s | 1 MiB |
| `access approve --json --desktop --stdin [--duration=<time>] -- <id>` | 195 s | 1 MiB |
| `access deny --json -- <id>` | 75 s | 64 KiB |
| `access revoke --json -- <id>` | 75 s | 64 KiB |

Service accounts:

| Arguments | Time | stdout |
| --- | --- | --- |
| `service-account list --json --project=<id>` | 45 s | 1 MiB |
| `service-account create --json --name=<name> --project=<id> [--expires-in=<days>] [--github=<owner/name> [--branch=<name>]]`, or `--gitlab=<path>` for `--github` | 105 s | 64 KiB |
| `service-account revoke --json --project=<id> --id=<id>` | 75 s | 64 KiB |

These commands get a payload on stdin: `secrets set` (the value), `vault add` and `vault
update` (a JSON document), the `password` commands, `unlock --recovery-code` and `recovery check`
(a JSON document), and every run with `--desktop --stdin` (the ticket, and for `password reset`
the new password beside it). A new secret is sent with `--create-only`; one that
replaces a value is sent without it. `project create`, `project unarchive` and `member add`
get `--yes` only after you confirmed the price that the CLI named. A run with `--review` may
print 1 MiB. `login --json` and `unlock --device` are also stopped 75 seconds
after their start if they printed nothing, and 15 seconds after their code ran out. CLI 0.16.1
gets `logout` without `--json`.

Each time the app loads all projects, it also looks for the ones that wait for access: `org list`,
then `org projects` for the first 16 organizations, four at a time. The whole lookup has 10 s, and
each of its commands gets what is left of them. The sidebar shows the projects when both answers
are in. If the lookup fails or runs out of time, it shows them without the ones that wait, and the
failure isn't shown. A row that can't be read is left out without a count.

## Limits and caveats

- LocalAuthentication is a UI gate, not encryption. Anything that can already
  run the CLI as your user can read the same metadata, and run `relic secrets get`,
  without this app. The commands that the CLI itself keeps from scripts are listed under
  "The CLI checks the question".
- A ticket is for the process that the app started. If the trusted file is a wrapper that
  starts `relic` as a child process, every ticket is refused, and the steps that need one
  end with "Not confirmed".
- Swift `String`s can't be reliably zeroed. Values are dropped as soon as
  possible, and the app overwrites the stdin buffer and the output of a command
  that printed a value after use, but copies may remain in process memory until
  it's reused.
- A shown value is on the screen and in the accessibility tree. Screen recording, screen
  sharing and assistive software can read it. The same goes for a shown token, and for a
  value you type while the eye is on. You can then also copy it out of the field, and that
  copy isn't marked or cleared.
- A clipboard manager that ignores the `ConcealedType` mark can keep a copied value.
- Closing the main window doesn't stop a Copy that you already asked for. A lock drops its
  answer, but doesn't stop the CLI: a command that was started runs on to its end or its
  time limit. Removing a collaborator and rotating a key can take minutes. The app asks
  before it quits meanwhile, and the CLI finishes without it.
- An exported file is plain text, and the app doesn't track or delete it. CLI 0.18.0 and
  older write a temporary file beside the target and rename it. If such a CLI is killed in
  between, that file can stay there with values in it. A lock doesn't stop an export that runs.
- An import writes 100 secrets at a time. If it fails later, a part is in the environment. The
  app says so and loads the list again. With CLI 0.18.0 or older, an entry without a value
  stops the import.
- macOS remembers the folder that you last used in the open and save panels.
- CLI 0.17.0 and older save "on" as their telemetry setting at their first run on a Mac, also
  when the app starts them. The app's own commands still aren't counted. What you run in
  Terminal later is, until you run `relic telemetry disable`.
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
- The app never answers a CLI prompt. If the CLI needs a login or a password, it fails fast
  and the app shows "Signed out", "The CLI is locked", "Stored password doesn't work" or
  "No encryption keys", with the form for the next step or, on a CLI without that command,
  the command for Terminal. Classification uses the code of the `--json` error envelope
  (`{"error":{"code","message"}}` on stdout) when it is a known one, and otherwise
  matches the wording.
- The copied reference is the item `id`, for use with `relic vault show|link|reveal <id>`
  in Terminal.
- A file item holds text. The app doesn't write it back to disk: use **Copy**, or `relic vault
  reveal <id> content` in Terminal.
- An item of a kind that only a newer CLI knows can be renamed, linked and deleted. Its fields
  can't be changed here.
- A vault link goes to an environment named `dev`, `development` or `local`, as the CLI
  has it.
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
add API, login and secret from the palette (with generate and reveal); search ranking, arrow keys,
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
policy on a secret and on an environment; a new secret as a number and as true or false;
delete a secret, undo it, and no undo after a lock; the same window with CLI 0.16.1 and
with a newer CLI.

Import and export: the panels as sheets on the window; hidden files such as `.env` in the
open panel; a file in Desktop, Documents, iCloud Drive and on another volume, with the
permission question of macOS; new, existing and unreadable entries, Keep Existing and
Replace Existing, the choice while the list scrolls, more than 300 entries of a kind, more
entries than fit, and the new plan after that failure; the format menu and the name's
extension; a name that exists; a cancelled Touch ID leaves no file; the file's mode; a
protected environment with and without a grant; the notice after a `.env` export with a key
in two folders; a lock with each panel and with the sheet open; the **File** menu and the
context menus; VoiceOver on the sheet; no key in a notice or in the unified log; the same
with CLI 0.16.1.

Timeline: the sheet from both context menus, from **More** and from the **Project** menu; the time
typed, changed with the arrows and set later than now, with the list after a short pause; a time in
daylight saving time; every section with its footer; a checkbox, **Select All** and **Deselect
All**, with more than 100 to tick; the keys of a section in one line with and without a checkbox;
the restore with its dots and the toast; a secret that is deleted in Terminal between the list and
**Restore**; no checkboxes and only **Done** in a project shared as read-only; Return and Escape in
both forms of the sheet, also while a part of the time is selected; a lock while it loads and while
it restores; the sheet keeps its size; VoiceOver on a row and its checkbox; the same with CLI 0.16.1.

Compare: the sheet from both context menus, from **More** and from the **Project** menu, missing or
disabled in a project with one environment; the skeleton, then both sections, one of them and none;
**Compare with** with one other environment and with many, and the skeleton after a change; secrets
in folders with the folder at the end of the row, and two folders whose names differ only in
capitals; more than 300 rows in a section; a long environment name in the pop-up button and in a
section's title; a list that fails, and the retry; a protected environment; Return and Escape; a
lock while it loads; the sheet keeps its size; VoiceOver on a row; the same with CLI 0.16.1.

Run in Terminal: both entries from the context menus of an environment and of a folder, from
**More** and from the **File** menu, with the toasts; each command pasted in Terminal, with a plain
name, a name with a space and one that starts with a dash; the entries missing, and disabled in the
**File** menu, for a name with a single quote and in an archived project; the **File** menu with the
vault in front; **Copy Connect Command** for a database and an SSH item from the context menu, from
**More** and from the **Vault** menu, and missing for other kinds.

Previews: the sheet from the context menu, from **More** and from the **Project** menu, missing or
disabled in somebody else's project and in an archived one; the skeleton, no preview, one and 10;
**New Preview…** disabled with 10, without a development environment and without a plan, each with its
reason; the keyboard in **Name** when the form opens; each sentence about a name; **From** with
folders, and the ticks gone after a change; a click on a name and on its checkbox; **Select All** with
more than 50; a secret deleted in Terminal before **Create**; the dots, and no way to close the sheet
meanwhile; **Delete…**; a preview that expires while the sheet is open; Return and Escape in the list
and in each step; **Copy Run Command**, pasted in Terminal; a lock in each step; the sheet keeps its
size; VoiceOver on a row, its menu and a checkbox; the list alone with CLI 0.16.1.

Stored values: Show and the countdown; each way a value hides (30 seconds, **Hide**, another
secret, another place, search, a change, closing the window, lock); Copy of a hidden and of a
shown value; `KEY=value`; the clipboard after 30 seconds, after another copy, after a lock
and after quitting; no copy on another device; a cancelled and a failed prompt; the prompt
with the unlock setting off; a Mac without Touch ID; a protected environment; an earlier
version; the read in the activity log.

Session: sign in with the browser, a denied and an expired code, **Cancel**, a lock while the
code waits; unlock with a wrong and with the right master password; a first master
password; change it; sign out in front of the lists and in front of a full-window state;
secure keyboard entry while a master password field has the keyboard; no typed password in
`ps`, in the unified log or in a crash report; the same window with CLI 0.16.1 and 0.17.0.

Ways back in: with the CLI locked, unlock with the browser, with another device, and with a
recovery code; a denied and an expired request; **Cancel**, a lock and quitting while the code
waits, after which `relic device list` elsewhere shows no request; a mistyped and an old recovery
code; the new master password that is asked for afterwards; a new master password with only this
Mac, and with a cancelled Touch ID; a new account's recovery code after its first master password;
create, replace, check and remove a code from Settings with the main window open and closed;
**Copy**, **Save…** over an existing file (`ls -l` says `-rw-------`) and **Print…** (black text in
Dark Mode), and a lock with each panel open; **Done** before the tick; approve a device with a
right, a wrong and an expired code; VoiceOver on both codes; Settings on a small screen; the same
window with a CLI that has none of these commands; no code in `ps` or in the unified log.

People: add a collaborator to a personal and to an organization's project, with the
fingerprint compared against `relic env shares` on the other account; a price; an unknown
email; a cancelled Touch ID; a role change; **Give Access**; **Allowed Emails…** with no email
and with more than fit, Return in the field, your own email, an email that is already
allowed, a removal, a lock; remove a collaborator on a large project, across a lock and with
Quit; a key that waits for rotation.

Projects that wait for access: a new member with no project yet, with **New Project…** in
**Projects** and nothing like it in the organization's section; the skeleton until all rows are
there, and no row that comes later; a click, a right-click and the arrow keys on a waiting row; both
tooltips; a long name beside **waiting**; more than 8 in one organization; the row after **Give
Access** and a reload; an account without an organization; a lock; VoiceOver on a row; the same with
CLI 0.16.1.

Environment shares: **Share…** from both context menus, from **More** and from the **Project**
menu, disabled for a protected environment and missing in somebody else's project; your own
email, an email without an account, a person who has the project; the key in the sheet against
**Your Key** on the other Mac; a cancelled Touch ID; a secret that changes while the question
is up; the toast; the list with no share and its two notes, with more than fit and with a
deleted project; both lines of the fingerprint beside **Copy**; **Refresh…** with its dots and
Touch ID; **Revoke…** and **Leave…**; Return and Escape in the list and in each step; **Copy
Command**, pasted in Terminal; a lock in each step; the sheet keeps its size; VoiceOver on a
row, its menu and the key; the same with CLI 0.16.1.

Protected environments: protect and unprotect; request, approve with another duration, deny,
withdraw; override with a reason; Show and Copy with a grant and after its end; revoke; a
request that changed between the review and **Approve**; a request for more than three
keys, with all of them under the pointer and in VoiceOver.

Service accounts: create one for anywhere and one for a repository; the token hidden, shown
and copied; the clipboard after 30 seconds; **Done** before any copy; a lock while the token
shows; VoiceOver on a hidden token; no token in `ps`, in the unified log or in a crash
report; revoke.

Vault items: Show and Copy of a field, also after the item changed on another device; a
field that is shown when an edit starts; edit with only a name and with one field; an edit
after a change elsewhere; expiration set, changed and removed; a certificate with and
without a date of its own; link, a link that would replace a variable, unlink; delete with
and without links; the context menu of a row that isn't selected.

Every kind of vault item: **Kind** with its symbols and the divider, from each section of the
sidebar and in the palette; each of the eight kinds saved with every field, and read back with Show;
a kind change with text in a field and in an editor, which empties both; the forms of SSH, certificate
and database scrolled to the end and back, with text in an editor that left the screen, saved, and
nothing of it lost; the buttons in place for every kind and for a long error; Return in a field, in an
editor and with **Save** disabled, ⌘↩ and Esc in each; ⌘G in a kind without **Generate**; the hints
at the bottom of the palette. **Choose File…** in New Credential and in Edit: the panel over the
sheet, hidden files, **Cancel**, a file in Documents with the permission question of macOS, a file
that is too long, empty, not text or a package, a file in iCloud Drive that isn't downloaded; the name
filled in when it was empty; the content hidden; a lock while the panel is open. Edit: the keyboard in
the first value; **Remove** and **Keep** for a field of one line and one of several, without a row
that moves; no such button for a required field and for an item whose page never loaded; a linked
field; the last of a database's URL and host; the same with CLI 0.17.0. The clipboard option after a
paste into a second secret field and into an editor. VoiceOver on an editor (its own name, and bullets
while it hides), on both buttons and on a removed field.

Value field: hidden, shown, pasted, several lines, 10,000 characters, an input method,
VoiceOver; Copy and Cut off while it hides; secure keyboard entry on with the keyboard and
off again after the eye, another field, another app, save, cancel and lock; the clipboard
option after a paste, and after another copy between the paste and the save.
