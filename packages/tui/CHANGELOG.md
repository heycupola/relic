# @repo/tui

## 0.7.0

### Minor Changes

- 23ec278: `relic usage` shows which apps read which keys, which keys nobody read for 60 days, and which apps went quiet. `relic usage retire` revokes the service accounts that only one app used and goes through the keys that only it read. The dashboard has the same under Usage in a project, and the terminal app lists the apps with `w`. Relic records key names per app and day, never values, commands, paths or output. `relic usage recording off` turns this off for an organization or an account.
- 23ec278: Making a recovery code, resetting the master password without a code, and approving a device now ask for the login password of your computer on macOS and Linux, in the CLI and the terminal app. `relic agent guard` refuses these commands, `relic recovery remove`, `relic password change`, `relic unlock --device` and the terminal app itself when a coding agent tries to run them, also inside `script`, `expect`, `tmux`, `screen` or `sh -c`.
- 23ec278: The terminal app suggests a smaller agent policy: press `m` in a project, then `s`. `relic agent suggest --json` also has the whole changed file, for editors.
- 23ec278: Losing your master password no longer has to mean losing your secrets. Create a recovery code with `relic recovery create`, in the terminal app or on the website, and keep it outside Relic. It opens your secrets and sets a new master password. `relic password reset` does the same on a device that still has your key. On a new device, `relic unlock --device` shows a code, and you approve it on a device or in a browser that is already unlocked. On the website, a passkey that supports it can unlock your secrets, and a new account can start with a passkey and a recovery code instead of a master password. Relic's server still can't open anything, so if you lose every way in, nobody can recover your secrets. Existing accounts have no recovery code until you create one.

### Patch Changes

- Updated dependencies [23ec278]
- Updated dependencies [23ec278]
  - @repo/auth@0.2.0

## 0.6.0

### Minor Changes

- 4d7a931: Relic now records what coding agents ask to run: the key names, the policy entry, the answer and the result, never the command or a value. `relic agent log` lists the runs, `m` opens them in the terminal app, and the dashboard shows them under Activity. The refusal of a command outside the agent policy no longer repeats the command.

## 0.5.2

### Patch Changes

- 3b8a0b4: An account can be found by email only by people it already works with or has allowed. `relic member add`, `relic env share` and the collaborators screen of the terminal UI give one answer for an email without an account, an account without encryption keys and an account that hasn't allowed you.

  Before you add a person or share an environment with them, they run `relic member allow <your email>`. Your email has to be verified. No step is needed for members of an organization you both belong to, for people who have access to a project you own, or for the owner of a project you have access to. In an organization's project, where only its members can be added, the answer says to invite the person instead. Shares that exist keep working.

  `relic member allowed` lists the emails an account has allowed, and `relic member disallow <email>` removes one. All three have `--json`. `relic member allow` also says when your own account has no encryption keys yet.

  The server enforces this, so an older CLI says that the person was not found when they haven't allowed you.

- a6ae230: `relic import` and the terminal UI's secrets editor import a `.env` line only when it is a whole assignment: a valid name, `=`, and a value. Every other line is reported by its line number, and its text is never printed: a line that is not `KEY=value`, a name that breaks the naming rules, an empty value, a quote that is never closed, and a value that spans lines without quotes, such as a pasted private key. Put such a value in quotes.

  An empty value (`KEY=`, or `""` in JSON and from a provider) is reported as invalid in the plan. Before, it was listed as new, and the write then failed for its whole batch of 100.

  In `relic import --json`, the `key` of an `invalid` entry of a `.env` source is always a position such as `line 3`, also for a duplicate name and for a value that is too long. The message for a quote that is never closed no longer names the key.

  The terminal UI's editor now reads `.env` text with the reader of `relic import`. Inline comments after unquoted values, `export` and backtick quotes work as they do there. A line without `=` is no longer ignored, and a quote that is never closed no longer takes the lines below it into its value: both are named under the editor with their line and block the save. `ctrl+t` waits while a line can't be read.

- cfbb8f5: The master password is no longer written to a file. On a device without a keychain that Relic can use, it was saved in plain text in `~/.config/relic/password` (`%APPDATA%\relic\password` on Windows). There it now stays only in the memory of the running process: a CLI command asks for it in a terminal when it needs it, and the terminal UI asks at each start. Nothing changes on a device with a keychain.

  A script on a device without a keychain that relied on the file now fails with `password_required`. Use a service account with `RELIC_SERVICE_TOKEN` there. On such a device `relic password unlock` fails with `password_not_saved`, because there is nowhere to save the password.

  A `password` file that exists is moved into a keychain that works and is empty, and deleted when the keychain already holds the same password. Without a keychain Relic doesn't use it, and deletes it when you type the password that it holds. Setting, changing or unlocking the password and `relic logout` delete it too.

- 27a6030: Telemetry is off for an installation where CLI 0.18.0 or earlier had saved it as on. Versions up to 0.17.0 could save that without a terminal to show the notice in, and the file doesn't say which version saved it, so that setting is no longer used. The next run in a terminal says once that telemetry is off, and `relic telemetry enable` turns it on, also where you had run it before. If telemetry was off, it stays off without a notice.
- Updated dependencies [cfbb8f5]
- Updated dependencies [27a6030]
  - @repo/auth@0.1.0
  - @repo/logger@0.0.4

## 0.5.1

### Patch Changes

- cc33b56: `relic member add` and the collaborators screen of the terminal UI find an account when its email was typed with capitals. The server stores emails in lowercase and compares them exactly, so `Sam@Example.com` found nobody. An email that finds nobody as it was typed is now looked up in lowercase too, and the review of `relic member add` shows the email of the account that was found.
- Updated dependencies [cc33b56]
- Updated dependencies [cc33b56]
  - @repo/logger@0.0.3
  - @repo/auth@0.0.4

## 0.5.0

### Minor Changes

- 7f8ec1d: The terminal UI has a new design that uses the whole terminal. A project shows its environments in a sidebar with a preview of what is in each one, `/` filters any list, and `ctrl+p` opens a searchable list of every command. It comes with eight themes, each with a dark and a light look. Pick one with "Switch theme" in that list or with the new `relic theme` command. Revoking a collaborator and rotating the key is now confirmed with `y` instead of `enter`.

  The CLI prints all its output in one style: a small colored mark in front of each result, details under it, and plain tables without borders. Every command has the same help screen. `--json` output and exit codes stay the same.

  The terminal UI and the tables of the CLI draw a control character in a name or a value as `?`, so the data of a project can't send commands to your terminal. Names in CLI messages are in double quotes.

### Patch Changes

- 7f8ec1d: Loading spinners in the terminal are small dot animations: a 0 that turns into a 1, a padlock while Relic works with keys, and two tails while it waits for an answer. The dots land as a tick when the work is done. Output that does not go to a terminal stays the same.
- Updated dependencies [7f8ec1d]
- Updated dependencies [7f8ec1d]
  - @repo/auth@0.0.3

## 0.4.1

### Patch Changes

- b2406f3: Show a project's status in the terminal UI only when it is shared, archived, or restricted, and use plainer text when Pro starts.

## 0.4.0

### Minor Changes

- 15986a6: Add organization projects with viewer and editor roles, for organizations whose plan includes them.

  - Invite members from the dashboard with an email link.
  - Create a project in an organization with `relic project create --org`, or move one in with `relic project move`.
  - Give new members access with `relic org approve`, from the TUI, or from the dashboard. Project keys are encrypted for them on your device.
  - Change what someone can do with `relic member role` and `relic project access`.
  - Finish waiting key rotations with `relic org rotate`.

  Removing someone from an organization no longer revokes projects shared with them by people outside it.

### Patch Changes

- 8e5ca7e: Show the plan name that the server reports in `relic whoami`, the MCP `whoami` tool, and the terminal UI, and explain when an account without a plan is read-only.

## 0.3.1

### Patch Changes

- 18f26ac: Read secret values that are bound to their environment, folder, and name. Relic does not write this format yet, so nothing changes for existing secrets.

## 0.3.0

### Minor Changes

- ff29c6d: Add organization SSO (SAML 2.0 and OIDC) with SCIM provisioning, DNS domain verification, and deprovisioning that revokes project access and queues project key rotation.

### Patch Changes

- 83f3882: Start `relic mcp --mode check` in a linked project to let a coding agent check requested key names without running code. Choose `--mode review` to approve a command and its exact keys locally. Reviewed runs return exit status without stdout or stderr. Existing `relic mcp` registrations keep their tool set and approval settings.

  In VS Code or Cursor, use **Relic: Copy Key Check for Agent** on a static environment reference to copy a names-only task. The terminal sign-in screen now uses the same tagline as the website.

## 0.2.1

### Patch Changes

- c42f98a: Fix extra blank space in TUI modals. The password prompt and log out confirmation now fit their content. The change password dialog no longer leaves empty rows when the new password field isn't focused, and password requirements stay visible while you fill in the form. The secret editor drops an empty row under its status line, gives that row to the editor, and says "1 secret" instead of "1 secrets".
- Updated dependencies [8fb270d]
  - @repo/auth@0.0.2

## 0.2.0

### Minor Changes

- 20740b2: Copy secrets and edit multi-line values in the TUI. Press `y` on a secret to copy its value (or `Y` for `KEY=value`). The clipboard clears after 30 seconds and falls back to OSC 52 over SSH. The TUI no longer captures the mouse, so the terminal's own drag-to-select and copy work everywhere. The secret editor now supports selection, select all, copy, cut, and undo/redo. Multi-line values such as JSON configs keep their line breaks: they are written in single quotes in `.env` format and shown as nested objects in JSON format, and unchanged JSON values keep their original text when saved. Pasting into name fields now keeps spaces.

## 0.1.2

### Patch Changes

- Update header subtitle to "End-to-end encrypted secrets" on login and home screens.

## 0.1.1

### Patch Changes

- eb07261: Tidy the TUI shortcut hints. The guide bar drops the `[key]` brackets, lays shortcuts out in evenly sized rows, and no longer lists the obvious `enter` action. Confirmation prompts (delete, archive, restore) now show their `y`/`n` choices in the guide bar instead of inline, secondary hints and dim labels are easier to read, and the password setup status uses the shared task bar. In development, log output now goes through `console` so the TUI captures it instead of drawing over the screen.
- Updated dependencies [eb07261]
  - @repo/logger@0.0.2

## 0.1.0

### Minor Changes

- aac60a8: Add secret rotation tracking. Each secret now records when its value last changed (renames, moves, scope changes, and project key rotation don't reset it), and rotation policies can be set per environment or per secret, with the secret policy taking precedence. New `relic rotation status`, `relic rotation set`, and `relic rotation clear` commands report ages and statuses, and `--fail-on-overdue` fails CI when a secret is overdue, using either a session or `RELIC_SERVICE_TOKEN`. The TUI shows value age and due or overdue markers next to secrets, and `r` sets a policy from the secret or environment view. The web dashboard lists overdue and due-soon secrets, and an opt-in weekly email digest lists overdue secrets. Only names, timestamps, and policies are used; values are never decrypted. Existing secrets are backfilled with `rotation:_backfillValueChangedAt`.
- aac60a8: Add secret history and rollback. Updates and deletes (single and bulk) now keep the previous encrypted value, and deleted secrets can be restored. Retention keeps the last 10 versions per secret on Free and 50 on Pro, based on the project owner's plan. New `relic history` and `relic rollback` commands, and a TUI history view (`t`) with restore. Restores are logged as `secret.restored`. Key rotation re-encrypts history on the owner's device, and the server purges any history left on the old key.

### Patch Changes

- Updated dependencies [19a539d]
  - @repo/auth@0.0.1
  - @repo/logger@0.0.1
