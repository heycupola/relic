# @repo/cli

## 0.21.0

### Minor Changes

- 23ec278: `relic agent guard` now refuses Relic commands that hand out secret values outside the agent policy and the approval: `relic run`, `relic export`, `relic shell`, `relic access run`, `relic env run`, `relic env use`, `relic secrets get`, `relic history --reveal`, `relic vault reveal` and `relic mcp --approval off`. It finds them with a full path and inside `script`, `sh -c`, `env -S`, `xargs` and `$(which relic)`. It also finds guarded commands written as `relic -- recovery create`, which it missed before. If your agent ran `relic run` itself, use `relic mcp --mode review` instead.
- 23ec278: `relic usage` shows which apps read which keys, which keys nobody read for 60 days, and which apps went quiet. `relic usage retire` revokes the service accounts that only one app used and goes through the keys that only it read. The dashboard has the same under Usage in a project, and the terminal app lists the apps with `w`. Relic records key names per app and day, never values, commands, paths or output. `relic usage recording off` turns this off for an organization or an account.
- 23ec278: Making a recovery code, resetting the master password without a code, and approving a device now ask for the login password of your computer on macOS and Linux, in the CLI and the terminal app. `relic agent guard` refuses these commands, `relic recovery remove`, `relic password change`, `relic unlock --device` and the terminal app itself when a coding agent tries to run them, also inside `script`, `expect`, `tmux`, `screen` or `sh -c`.
- 23ec278: `relic agent suggest` compares `[[agent.commands]]` with what coding agents asked for in the last 30 days and proposes a smaller policy as a diff. It changes nothing by itself. `relic policy check` finds out whether a change to `relic.toml` lets agents do more, with exit codes for CI. In GitHub Actions, `policy-check` shows the findings in the pull request, and `policy-reviewers` requires an approval.
- 23ec278: The terminal app suggests a smaller agent policy: press `m` in a project, then `s`. `relic agent suggest --json` also has the whole changed file, for editors.
- 23ec278: Losing your master password no longer has to mean losing your secrets. Create a recovery code with `relic recovery create`, in the terminal app or on the website, and keep it outside Relic. It opens your secrets and sets a new master password. `relic password reset` does the same on a device that still has your key. On a new device, `relic unlock --device` shows a code, and you approve it on a device or in a browser that is already unlocked. On the website, a passkey that supports it can unlock your secrets, and a new account can start with a passkey and a recovery code instead of a master password. Relic's server still can't open anything, so if you lose every way in, nobody can recover your secrets. Existing accounts have no recovery code until you create one.

### Patch Changes

- 23ec278: `relic mcp` refuses to run commands when the nearest `relic.toml` isn't valid TOML. Before, a syntax error turned the agent policy off, and only the approval prompt was left. This also stops runs in projects without a policy until the file is fixed.

## 0.20.3

### Patch Changes

- 75001c9: `relic agent guard` stops more ways to print a secret file: `ls -A | xargs cat`, `xargs -a .env echo`, and `git stash show -p`, `git diff` and `git show` when they would print the changes of a `.env` or key file. Plain `ls -A`, `git stash list` and `git diff --stat` go on.

## 0.20.2

### Patch Changes

- eb4080b: `check-keys` says why it failed. When the project has no environment with the name that the MCP server was started with, such as `development`, the error names it and tells the user to create it or to start the server with `--environment`. The same goes for a missing folder. Before, every failure was "Could not check keys".

## 0.20.1

### Patch Changes

- 24719dc: `relic agent guard`, the hook of the Claude Code plugin, let some reads of a secret file through. Update if you use the plugin.

  - It now refuses a search of a folder that would reach a `.env` or key file: `grep -r`, `rg`, `ag`, `git grep`, `find -exec`, `find | xargs`, and the Grep tool. The refusal names the options that leave those files out, and a search that can't reach one goes on.
  - It now checks the path that the shell makes of `$HOME`, `$PWD` and other variables, `cd` earlier in the line, globs and loops. Before, `cat $HOME/.aws/credentials`, `cd config && cat server.pem` and `cat config/*` went through.

  `relic mcp --mode check` starts in a folder without `relic.toml`. `check-keys` then answers with the next step: `relic scan --agents`, then `relic init`. Before, a new install of the plugin showed a failed server.

- 969293f: The approval prompt for a command in `[[agent.commands]]` now names only the keys that the entry gives. Before, it listed every key of the environment, although the command got only the chosen ones.

## 0.20.0

### Minor Changes

- 4d7a931: Two new settings for an `[[agent.commands]]` entry in `relic.toml`. `lease = "15m"` gives the command a temporary PostgreSQL role instead of the project's password, and drops it when the command ends. `output = "redacted-tail"` returns the last lines of a failed command without the values Relic knows. The approval prompt shows both. Older CLI versions refuse a policy with these fields, so update everyone in the project first. Database leases, also from the personal vault, now work on PostgreSQL 16 and later without a superuser when there is one group role to grant.
- 4d7a931: Relic now records what coding agents ask to run: the key names, the policy entry, the answer and the result, never the command or a value. `relic agent log` lists the runs, `m` opens them in the terminal app, and the dashboard shows them under Activity. The refusal of a command outside the agent policy no longer repeats the command.
- 4d7a931: `relic scan --agents` lists the `.env` and key files a coding agent could open from the current directory, without printing values or variable names. A new Claude Code plugin adds the MCP server in check mode, the Relic skill, and a hook (`relic agent guard`) that stops known reads of those files.

## 0.19.0

### Minor Changes

- eb8d591: `relic org approve` asks a person before it gives out project keys. At a terminal it shows each project with the people who would get its key, and goes on only after you type the person's email, or the number of people when there is more than one. It needs an interactive terminal and refuses to run in CI. `--yes` no longer skips the question. A script that ran it with `--json`, with or without `--yes`, now gets the error `approval_required`, and one that runs it with `--yes` and no terminal is refused too. Nothing is changed in either case. The command also takes `--review --json` and `--desktop --stdin --json`, which Relic Desktop uses to confirm **Give Access**.

  An account without encryption keys is refused before the question.

- a6ae230: `relic export` has `--format env` and `--format json` for the file format. With `--format`, `--json` prints one JSON document about the export (the file, the number of secrets and the warnings), prints a failure as the JSON error, and never asks. It needs `--output`. `--json` without `--format` still means the JSON file format.

  `relic export --output` writes the values to that file only. It no longer writes a temporary file beside it first.

- 3b8a0b4: An account can be found by email only by people it already works with or has allowed. `relic member add`, `relic env share` and the collaborators screen of the terminal UI give one answer for an email without an account, an account without encryption keys and an account that hasn't allowed you.

  Before you add a person or share an environment with them, they run `relic member allow <your email>`. Your email has to be verified. No step is needed for members of an organization you both belong to, for people who have access to a project you own, or for the owner of a project you have access to. In an organization's project, where only its members can be added, the answer says to invite the person instead. Shares that exist keep working.

  `relic member allowed` lists the emails an account has allowed, and `relic member disallow <email>` removes one. All three have `--json`. `relic member allow` also says when your own account has no encryption keys yet.

  The server enforces this, so an older CLI says that the person was not found when they haven't allowed you.

- cfbb8f5: The master password is no longer written to a file. On a device without a keychain that Relic can use, it was saved in plain text in `~/.config/relic/password` (`%APPDATA%\relic\password` on Windows). There it now stays only in the memory of the running process: a CLI command asks for it in a terminal when it needs it, and the terminal UI asks at each start. Nothing changes on a device with a keychain.

  A script on a device without a keychain that relied on the file now fails with `password_required`. Use a service account with `RELIC_SERVICE_TOKEN` there. On such a device `relic password unlock` fails with `password_not_saved`, because there is nowhere to save the password.

  A `password` file that exists is moved into a keychain that works and is empty, and deleted when the keychain already holds the same password. Without a keychain Relic doesn't use it, and deletes it when you type the password that it holds. Setting, changing or unlocking the password and `relic logout` delete it too.

### Patch Changes

- a6ae230: `relic import --delete-source` no longer deletes a symbolic link. Deleting the link left the file it points to in place, while the command reported the source as deleted. Now the link stays and the command says why. With `--json`, `sourceDeleted` is `false` and `warnings` has the reason.

  A file whose secrets are all in Relic already is deleted, as the docs say. A file that can't be deleted no longer fails an import that stored everything: the command warns and exits with 0.

- 24b6672: `relic env share --json` answers `environment_not_found` for an environment that the project doesn't have. It answered `failed`.
- a6ae230: `relic import` and the terminal UI's secrets editor import a `.env` line only when it is a whole assignment: a valid name, `=`, and a value. Every other line is reported by its line number, and its text is never printed: a line that is not `KEY=value`, a name that breaks the naming rules, an empty value, a quote that is never closed, and a value that spans lines without quotes, such as a pasted private key. Put such a value in quotes.

  An empty value (`KEY=`, or `""` in JSON and from a provider) is reported as invalid in the plan. Before, it was listed as new, and the write then failed for its whole batch of 100.

  In `relic import --json`, the `key` of an `invalid` entry of a `.env` source is always a position such as `line 3`, also for a duplicate name and for a value that is too long. The message for a quote that is never closed no longer names the key.

  The terminal UI's editor now reads `.env` text with the reader of `relic import`. Inline comments after unquoted values, `export` and backtick quotes work as they do there. A line without `=` is no longer ignored, and a quote that is never closed no longer takes the lines below it into its value: both are named under the editor with their line and block the save. `ctrl+t` waits while a line can't be read.

- 27a6030: Telemetry is off for an installation where CLI 0.18.0 or earlier had saved it as on. Versions up to 0.17.0 could save that without a terminal to show the notice in, and the file doesn't say which version saved it, so that setting is no longer used. The next run in a terminal says once that telemetry is off, and `relic telemetry enable` turns it on, also where you had run it before. If telemetry was off, it stays off without a notice.

## 0.18.0

### Minor Changes

- cc33b56: `relic vault link`, `relic member add`, `relic access unprotect` and `relic access override` ask a person first, as `relic vault reveal` and `relic access approve` do. At a terminal each one shows what is about to happen and waits for your answer: a yes for a vault link, the email for a new collaborator, the environment's name for the other two. Each needs an interactive terminal and refuses to run in CI. A script that ran one of them with `--json` now gets the error `approval_required`, and nothing is changed. Relic Desktop confirms them with `--review --json` and `--desktop --stdin --json`.

  `relic access unprotect` tells you before the question when your role can't change the protection, and `relic access override` when the environment or the folder doesn't exist or the environment isn't protected. An override is recorded for the environment and the folder that were shown: it fails with `review_changed` when a name points somewhere else by then. The question of `relic vault link` names the project, and `relic member add` shows the access that every member of an organization has in the project. `relic member add` refuses your own email before it asks.

- cc33b56: More `--json` results that an app can read without matching a sentence:

  - `relic access list --json` has `environmentId` and `folderId` in every request, and `relic access protect`, `unprotect`, `request` and `override` take `--environment-id` and `--folder-id` in place of the names.
  - The review of `relic access approve` names the approving account. If another account is signed in by the time of the approval, nothing is approved.
  - New error codes: `request_exists` (with `requestId`), `request_not_found` and `request_closed` for access requests, `user_not_found` and `already_member` for `relic member add`, `item_changed` for a vault item that changed elsewhere, and `limit_reached` (with `limit`) for the service accounts of a project. These cases had the code `failed` before. `relic member role`, `member remove` and `service-account revoke` answer `item_not_found` for someone or something that isn't there.
  - `relic vault link` without `--override` for a name that exists keeps `invalid_option` and adds `confirmation: "override"` and `confirmationMessage`.
  - `relic limits --json` has `serviceAccounts` with `used` and `limit`.
  - `relic service-account create` answers `no_keys` for an account without encryption keys, where it said `password_required`.
  - `relic access list --project` and `relic org approve --project` fail with `project_not_found` for a project that doesn't exist. Both printed an empty result before.

- cc33b56: `relic login --json` signs in without opening a browser. It prints the code to approve and then the result, one JSON document per line, and it asks the server about a stored session before it says `logged_in`. Its errors are `login_denied`, `login_expired` and `network`. Without `--json`, a denied or expired sign-in now ends with its own sentence.

  `relic password set` creates the encryption keys of a new account and stores the master password on this device, at a hidden prompt or with `--stdin --json`. The standalone binary has no terminal UI, so this was not possible there before. An account that has keys answers `keys_exist`. The messages for an account without keys, and for a device without a stored password, now name `relic password set` and `relic password unlock`.

  When a password was changed or created but couldn't be stored on the device, the error code is `password_not_saved`.

### Patch Changes

- cc33b56: `relic member add` and the collaborators screen of the terminal UI find an account when its email was typed with capitals. The server stores emails in lowercase and compares them exactly, so `Sam@Example.com` found nobody. An email that finds nobody as it was typed is now looked up in lowercase too, and the review of `relic member add` shows the email of the account that was found.
- cc33b56: The CLI sends no telemetry before its notice was shown. A run whose stderr isn't a terminal, such as one that an app or a script starts, used to count as the first run: the notice went nowhere and telemetry was on from then. Such a run now shows no notice, saves no preference and sends nothing, and the next run in a terminal shows the notice. A run in CI never counts as the first run either. `relic telemetry status`, `enable` and `disable` take `--json` and print `{ "enabled": true }` or `{ "enabled": false }`. Without a saved preference the status is off, and `enable` and `disable` fail when the preference can't be saved.
- cc33b56: A usage error no longer repeats an argument, an unknown command, or the value that an option was given. `relic secrets set KEY value` printed the value back as an unexpected argument, and an unknown command or a wrong option value was quoted too. The message now counts the unexpected arguments and names the command and the options that it has. An option that the command doesn't have is named only when it is made of lowercase letters and dashes, and never under `relic password`. `relic secrets get`, `delete` and `scope` don't repeat a key that has the form `KEY=value`, and a vault command says "Not a vault item ID" before any request when the ID has another form.

  `relic secrets get` and `relic history --reveal` unlock the project key before they ask for the values of a protected environment, so a missing or wrong master password no longer uses a grant or writes to the activity log. `relic profile suggest`, `relic check --scan` and `relic dev --scan` stop with a message in a folder that is far larger than a project, instead of reading a whole disk. The spinner no longer writes without end in a terminal that reports a width of 0.

## 0.17.0

### Minor Changes

- 7f8ec1d: More commands work from scripts and apps. `relic service-account create`, `list` and `revoke`, `relic access protect`, `unprotect`, `deny` and `revoke`, `relic env create`, `delete` and `revoke`, and `relic vault delete` and `unlink` now accept `--json`. `relic env revoke --yes` skips the confirmation and works without a terminal. `relic access request --json` and the outgoing requests in `relic access list --json` also show the reason, the end reason and the creation time.

  The new `relic limits` command shows how many projects and shares your plan includes and how many are used. The new `relic project unarchive` command brings an archived project back.

  `relic vault update --stdin --merge` changes only the name and fields you pass, and `--if-revision` stops the update when the item has changed.

  `relic secrets set --create-only` fails when the secret already exists, and `--type` sets the value type, which `--json` now shows. `relic secrets get` works in protected environments with an approved access grant, or with the one you pass in `--grant`.

  `relic secrets`, `export`, `history`, `rollback`, `timeline`, `rotation`, `rotate` and `import` accept an environment or folder ID as well as a name.

  `--json` errors have two new codes: `secret_exists` and `item_not_found`. Vault commands now also use the common codes, such as `network` and `password_required`.

  Fixed: `relic vault add` and `relic vault update` accept `--stdin` with `--generate` when the input leaves out the generated field. `relic access request`, `override` and `list` and `relic env list` now print `--json` failures as JSON.

- 7f8ec1d: `--json` errors have five new codes: `rate_limited`, `plan_required`, `permission_denied`, `project_inaccessible` and `grant_required`. These cases had the code `failed` before, so a script that matches `failed` for them needs the new code. One case had `invalid_option`: changing a project, or restoring with `relic timeline --restore`, in a project that is shared with you as read-only. It is `permission_denied` now. Errors can also carry `retryAfterSeconds` and `upgradeUrl`, and a paid action without `--yes` carries `confirmation` and `confirmationMessage`. Commands that run with `RELIC_API_KEY` or `RELIC_SERVICE_TOKEN` name the same cases.

  `relic secrets get --audit` and `relic history --reveal --audit` record the read in the project's activity log.

  The new `relic secrets scope` command changes a secret's scope without sending its value again.

  `relic secrets --json --details` shows the email of the last editor as `updatedByEmail`.

  Fixed: `relic secrets -e <env>` shows the server's sentence when the server refuses the listing, not the error's raw data. Vault commands show the server's own sentence for too many requests, a missing role, or a plan limit.

- 7f8ec1d: Scripts and apps can do more with the CLI's JSON output. `relic whoami`, `relic logout`, `relic import`, `relic rollback`, `relic rotation set` and `relic rotation clear` now accept `--json`. `relic import --json` needs `--dry-run` or `--yes`, and `relic rollback --json` needs `--yes`.

  The new `relic password unlock` command checks your master password and stores it on this device, from a hidden prompt or stdin.

  `relic projects --json` also shows what you can manage, organization access, protected environments, rotation policies and what could not be loaded. `relic secrets --json --details` adds IDs, value types, dates, the last editor and rotation policies. `relic history --reveal --version <n>` decrypts only one version.

  `--json` errors have four new codes: `password_required`, `password_incorrect`, `no_keys` and `network`. `relic history --json`, `relic rotation status --json` and commands called with a missing or unknown option now print their errors as JSON too. `relic history --json --reveal` now always needs `--yes`.

  Fixed: when the server can't be reached, commands and the terminal UI say "Couldn't reach Relic" instead of "Not logged in". Refreshing the session times out after 30 seconds, and `relic projects` fails instead of listing projects without their environments.

- 7f8ec1d: `relic vault reveal`, `relic access approve`, `relic env share` and `relic env refresh` can be confirmed in Relic Desktop instead of at a terminal. The app runs them with `--review --json` to get what there is to confirm, and with `--desktop --stdin --json` and its ticket to carry it out. `--desktop` never falls back to a prompt, and it is refused in CI and with `RELIC_API_KEY` or `RELIC_SERVICE_TOKEN`. These commands add seven `--json` error codes: `desktop_unavailable`, `desktop_unsupported`, `approval_required`, `approval_busy`, `approval_failed`, `ticket_rejected` and `review_changed`.

  Approving a protected environment request now names the environment and folder that you reviewed. The server refuses the approval when the request's names point at another location by then.

  `relic mcp` sends the key names of a reviewed run to Relic Desktop with its approval request, as the terminal prompt already shows them. The CLI no longer reads `RELIC_DESKTOP_APPROVAL_DIR`.

- 7f8ec1d: The terminal UI has a new design that uses the whole terminal. A project shows its environments in a sidebar with a preview of what is in each one, `/` filters any list, and `ctrl+p` opens a searchable list of every command. It comes with eight themes, each with a dark and a light look. Pick one with "Switch theme" in that list or with the new `relic theme` command. Revoking a collaborator and rotating the key is now confirmed with `y` instead of `enter`.

  The CLI prints all its output in one style: a small colored mark in front of each result, details under it, and plain tables without borders. Every command has the same help screen. `--json` output and exit codes stay the same.

  The terminal UI and the tables of the CLI draw a control character in a name or a value as `?`, so the data of a project can't send commands to your terminal. Names in CLI messages are in double quotes.

### Patch Changes

- 7f8ec1d: With `--json`, a command that doesn't exist prints the error document too, for example `relic member invite --json`. A mistyped command is now named before an option it was given: `relic sercets --json` says `Unknown command "sercets"` instead of `Unknown option --json`. The `message` of a failed `relic secrets --json` no longer starts with `Error:`.
- 7f8ec1d: Fixed: commands that run at the same time, or a command beside the terminal UI, could answer "Not logged in" when one of them had just refreshed the session. The session file is now replaced in one step and read in one step, and it is written with mode `0600`.
- 7f8ec1d: `--stdin` reads a short file again. With `relic secrets set KEY --stdin < file`, `relic password change --stdin < file`, `relic vault add --stdin < file`, or a here-document in zsh, the released build read nothing from a file under 64 KiB. A pipe was not affected.
- 7f8ec1d: Loading spinners in the terminal are small dot animations: a 0 that turns into a 1, a padlock while Relic works with keys, and two tails while it waits for an answer. The dots land as a tick when the work is done. Output that does not go to a terminal stays the same.
- a452ebe: `relic upgrade` checks the installed version before it reports success. When the package manager leaves the old version in place, it says so and exits with code 1.

## 0.16.1

### Patch Changes

- b2406f3: Show a project's status in the terminal UI only when it is shared, archived, or restricted, and use plainer text when Pro starts.

## 0.16.0

### Minor Changes

- 8e5ca7e: Add `relic export` to decrypt an environment and its folders on your device and write them as a `.env` file or JSON.
- 15986a6: Add organization projects with viewer and editor roles, for organizations whose plan includes them.

  - Invite members from the dashboard with an email link.
  - Create a project in an organization with `relic project create --org`, or move one in with `relic project move`.
  - Give new members access with `relic org approve`, from the TUI, or from the dashboard. Project keys are encrypted for them on your device.
  - Change what someone can do with `relic member role` and `relic project access`.
  - Finish waiting key rotations with `relic org rotate`.

  Removing someone from an organization no longer revokes projects shared with them by people outside it.

### Patch Changes

- 70c5281: Update dependencies with known security issues.
- 8e5ca7e: Show the plan name that the server reports in `relic whoami`, the MCP `whoami` tool, and the terminal UI, and explain when an account without a plan is read-only.
- 15986a6: Add `--json` to `relic secrets set` and `relic secrets delete`, and look up an organization's pending invitations with an index.

## 0.15.0

### Minor Changes

- 7e56667: `relic mcp` now asks for local approval before each `run-with-secrets` call when `--approval` isn't set. Previously, it ran commands without asking. If no prompt is available, such as on Windows, in containers, or in CI with a service token, the run is refused; pass `--approval off` to keep the old behavior. `--mode check`, `--mode review`, and explicit `--approval` settings don't change.

### Patch Changes

- 7e56667: Update dependencies to pick up upstream security fixes, including the MCP SDK used by `relic mcp`.
- 18f26ac: Read secret values that are bound to their environment, folder, and name. Relic does not write this format yet, so nothing changes for existing secrets.

## 0.14.0

### Minor Changes

- 6dd8900: `relic browser install` now defaults to the Chrome Web Store extension ID (`mbofjldndffjneofkdkelbgbcneijleb`). Pass `--extension-id` only for an unpacked build.

## 0.13.0

### Minor Changes

- 83f3882: Start `relic mcp --mode check` in a linked project to let a coding agent check requested key names without running code. Choose `--mode review` to approve a command and its exact keys locally. Reviewed runs return exit status without stdout or stderr. Existing `relic mcp` registrations keep their tool set and approval settings.

  In VS Code or Cursor, use **Relic: Copy Key Check for Agent** on a static environment reference to copy a names-only task. The terminal sign-in screen now uses the same tagline as the website.

- ff29c6d: Add scriptable `relic project`, `environment`, `folder`, `member`, `password`, and `secrets set/get/delete` commands; secret references; `relic rotate` for Stripe, AWS, and PostgreSQL; short-lived PostgreSQL leases with `relic run --db-lease`; `relic scan logs` and `relic scan github`; `relic browser install`; an MCP agent policy in `relic.toml`; Touch ID approvals through Relic Desktop; and protected environments with second-member grants and break-glass overrides.

### Patch Changes

- 77d15b2: `relic browser install --help` now says `--extension-id` is required until the Chrome Web Store listing is live, and the MCP `run-with-secrets` description says the `[[agent.commands]]` policy applies only when `relic.toml` defines it.
- 77d15b2: Remove the model-settable `allowDangerousEnvDump` argument from the MCP `run-with-secrets` tool and gate environment-dump opt-in on `RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP=true` on the MCP server process (unavailable in review mode). Block high-signal interpreter environment-dump one-liners (`node`, `bun`, `deno`, `python`, `ruby`, `perl`, `php`) by default.
- 77d15b2: Require a Pro plan on the project owner to enable protection on an environment. Turning protection off remains available on Free, and environments that are already protected stay enforced after a downgrade. Show the Pro upgrade prompt in `relic access protect` when the server returns `PROTECTED_ENVIRONMENT_PRO_REQUIRED`.

## 0.12.0

### Minor Changes

- 5e0e203: Define application profiles in `relic.toml` and select them in the CLI, VS Code tasks and launch configurations. Use `relic where` to find declared references and `relic dev` to check a new checkout.

  The new personal vault encrypts typed credentials independently of project keys. Opt into private development links with `--personal`. Request selected credentials for a limited time with `relic access`, run an expiring development preview with `relic env`, or review retained history with `relic timeline`. To review agent runs locally, start `relic mcp --approval ask`.

  Publish a read-only copy of one environment with `relic env share`, review changes with `relic env refresh`, and revoke access separately from project membership. Check personal expiration dates with `relic vault health`, start confirmed PostgreSQL or SSH sessions with `relic connect`, and opt into local deployment history with `relic push --record-receipt`.

  Existing project, environment and folder commands keep their defaults. Deploy the matching backend before distributing the new clients. The macOS menu bar app, save-only Chrome extension and optional macOS Chrome login filler are separate local builds.

- 21dc3bc: On macOS and Linux, `relic run` and `relic shell` now use [the Rust runner's `exec` path](https://docs.withrelic.com/development/runner#macos-and-linux-behavior). Your command keeps the native CLI's PID and receives the injected values without a separate CLI process retaining them. Windows behavior is unchanged.

  - **Breaking for Unix FFI callers:** `run_with_secrets` no longer returns on success. Call it in a separate process if the caller must keep running.
  - **Supervisors:** Check for termination by signal instead of looking only for a numeric exit code. Bash and Zsh still display `128 + N` for signal `N`.
  - **Containers:** If the native CLI runs as PID 1, use `docker run --init` or handle `SIGTERM` in your program.
  - **After launch:** Relic no longer prints a shell departure message or sends `cli_run_completed` or `cli_shell_completed` after a successful `exec`.

## 0.11.2

### Patch Changes

- Block common environment-dump commands (`env`, `printenv`, bare `set`, PowerShell `Env:`, and shell `-c` wrappers) in `relic mcp` `run-with-secrets` unless `allowDangerousEnvDump` is explicitly enabled.
- Require an explicit audience on new service-account OIDC policies.
- Publish Relic (`io.github.heycupola/relic`) to the Official MCP Registry on each CLI release.

## 0.11.1

### Patch Changes

- 8fb270d: Ask for keychain access only once when the TUI starts. On macOS, opening the TUI used to show the "relic wants to access key com.relic.tui" prompt twice, because two parts of the TUI read the stored password at the same time before the first read finished. Concurrent reads now share a single keychain request.
- c42f98a: Fix extra blank space in TUI modals. The password prompt and log out confirmation now fit their content. The change password dialog no longer leaves empty rows when the new password field isn't focused, and password requirements stay visible while you fill in the form. The secret editor drops an empty row under its status line, gives that row to the editor, and says "1 secret" instead of "1 secrets".

## 0.11.0

### Minor Changes

- 20740b2: Copy secrets and edit multi-line values in the TUI. Press `y` on a secret to copy its value (or `Y` for `KEY=value`). The clipboard clears after 30 seconds and falls back to OSC 52 over SSH. The TUI no longer captures the mouse, so the terminal's own drag-to-select and copy work everywhere. The secret editor now supports selection, select all, copy, cut, and undo/redo. Multi-line values such as JSON configs keep their line breaks: they are written in single quotes in `.env` format and shown as nested objects in JSON format, and unchanged JSON values keep their original text when saved. Pasting into name fields now keeps spaces.

## 0.10.2

### Patch Changes

- Clarify CLI, TUI, and MCP descriptions around end-to-end encrypted secrets for developers and AI agents.

## 0.10.1

### Patch Changes

- eb07261: Tidy the TUI shortcut hints. The guide bar drops the `[key]` brackets, lays shortcuts out in evenly sized rows, and no longer lists the obvious `enter` action. Confirmation prompts (delete, archive, restore) now show their `y`/`n` choices in the guide bar instead of inline, secondary hints and dim labels are easier to read, and the password setup status uses the shared task bar. In development, log output now goes through `console` so the TUI captures it instead of drawing over the screen.

## 0.10.0

### Minor Changes

- aac60a8: Add `relic guard` to block commits that leak secrets. `relic guard scan` flags committed or staged dotenv files and exact occurrences of your decrypted Relic secret values, matched locally with a multi-pattern search. It scans paths, staged content (`--staged`), or lines added in a commit range (`--range`), prints only key names, locations, and masked previews, supports `--json`, and exits non-zero on findings. `relic guard install` adds a pre-commit hook that chains any existing hook, or prints the snippet for lefthook, husky, and pre-commit (and can edit `lefthook.yml` with consent). Findings can be silenced with a `relic-guard-ignore` comment or a `.relicguardignore` file, and dotenv files can be allowed via `[guard] allow` in `relic.toml`.
- aac60a8: Safer runs, clearer errors and a refreshed TUI.

  - Endpoint overrides are now `RELIC_CONVEX_URL`, `RELIC_CONVEX_SITE_URL` and `RELIC_SITE_URL`, so a project's own `CONVEX_URL` no longer redirects the CLI.
  - `relic run` accepts `--inherit-env` and exits with 127 when the command is not found; signal exits report 128+signal.
  - MCP command runs redact secret values from output and time out instead of hanging.
  - `whoami` and `projects` exit with 1 on authentication errors; `upgrade` recognizes curl installs.
  - Shared projects are now read-only for collaborators; only the owner can create, rename or delete environments, folders and secrets.
  - The TUI verifies your password on unlock, decrypts values on demand, rejects writes made against a rotated project key and adds shortcuts for editing, saving and navigation.

- aac60a8: Add `relic check` to catch missing environment variables before a deploy. It compares required key names from `.env.example`, `.env.sample`, `.env.template`, `--from` files, and optional `--scan` of JS/TS/Python sources with the secrets in an environment, and exits non-zero when a key is missing. `--compare <env>` shows key-name drift between two environments, `--strict` also fails on unused keys and drift, and `--json` prints a machine-readable report. Keys can be skipped with `--ignore` or `[check] ignore` in `relic.toml`. The command reads names only and never fetches or decrypts values; the backend adds a names-only `secret.listSecretNames` query plus `/api/secrets/names` (API key) and `/api/sa/secrets/names` (service token) routes that enforce the same access rules as export.
- aac60a8: Add `relic import` for moving secrets into Relic in one command. It reads dotenv files (comments, `export`, all quote styles, multiline values, escapes), JSON in the TUI format or as a flat object, stdin, and the Doppler, Infisical, Vercel, and 1Password sources. Values are encrypted on your device before upload. A names-only plan shows new, changed, unchanged, skipped, and invalid secrets, and `--overwrite`, `--skip-existing`, and `--dry-run` control what gets written.
- aac60a8: Add `relic push` to sync an environment's secrets into a deploy platform's secret store. Supported targets are Vercel (REST API, using `VERCEL_TOKEN` or the Vercel CLI login), Cloudflare Workers (`wrangler secret bulk` on stdin, with a `CLOUDFLARE_API_TOKEN` API fallback), GitHub Actions (`gh secret set`, repository or environment level), and Fly.io (`fly secrets import`). Values are decrypted locally and sent only to the platform, never written to disk or printed. A names-only plan is shown before writing, `--dry-run` stops after the plan, production-like targets ask for confirmation, CI requires `--yes`, and `--prune` is the only way platform secrets get deleted. `--scope` accepts several scopes, such as `client,shared`.

  The secret export endpoints accept an optional `scopes` array and `push` metadata. Push exports record a new `secrets.pushed` audit log action with the target, destination, and count (never values), shown in the dashboard activity feed.

- aac60a8: Add `relic shell` to open an interactive subshell with decrypted secrets in its environment, so local commands like `bun run dev` work without a `relic run` prefix or a `.env` file. It accepts the same `-e`, `-f`, `-s`, `-p`, and `--inherit-env` flags as `relic run`, reuses its session, service token, and API key auth plus the local cache, and starts `$SHELL` (falling back to `/bin/sh`, or `%COMSPEC%` on Windows) through the Rust runner so values are never written to disk. The shell sets `RELIC_SHELL=1`, `RELIC_ENVIRONMENT`, and, when known, `RELIC_PROJECT_ID`, `RELIC_FOLDER`, and `RELIC_SCOPE` for prompt integration, refuses to nest unless `--force` is passed, and forwards the shell's exit code.
- aac60a8: Add secret rotation tracking. Each secret now records when its value last changed (renames, moves, scope changes, and project key rotation don't reset it), and rotation policies can be set per environment or per secret, with the secret policy taking precedence. New `relic rotation status`, `relic rotation set`, and `relic rotation clear` commands report ages and statuses, and `--fail-on-overdue` fails CI when a secret is overdue, using either a session or `RELIC_SERVICE_TOKEN`. The TUI shows value age and due or overdue markers next to secrets, and `r` sets a policy from the secret or environment view. The web dashboard lists overdue and due-soon secrets, and an opt-in weekly email digest lists overdue secrets. Only names, timestamps, and policies are used; values are never decrypted. Existing secrets are backfilled with `rotation:_backfillValueChangedAt`.
- aac60a8: Add secret history and rollback. Updates and deletes (single and bulk) now keep the previous encrypted value, and deleted secrets can be restored. Retention keeps the last 10 versions per secret on Free and 50 on Pro, based on the project owner's plan. New `relic history` and `relic rollback` commands, and a TUI history view (`t`) with restore. Restores are logged as `secret.restored`. Key rotation re-encrypts history on the owner's device, and the server purges any history left on the old key.
- aac60a8: Add `relic secrets -e <env>` to list secret names and scopes in an environment (never values), and `--json` output for `relic secrets` and `relic projects` (plus `relic projects --project <id>`). JSON errors are printed as `{"error": {"code", "message"}}` with exit code 1, so editors and scripts can tell "not logged in" from other failures.
- 19a539d: Add beta support for Windows. `relic run` now starts commands on Windows with a cleared environment and an allowlist of system variables, finds `.cmd` and `.bat` shims such as `npm.cmd` through `PATHEXT`, stays alive through Ctrl+C to report the command's exit code, and loads the runner and TUI libraries correctly from the standalone `relic.exe`. Config lives in `%APPDATA%\relic`, the password file fallback is restricted to the current user on every platform, and `relic upgrade` detects the binary that is actually running (including Scoop and install-script installs) and explains how to upgrade when Windows locks `relic.exe`. A PowerShell installer is available at `irm https://withrelic.com/install.ps1 | iex`.

### Patch Changes

- 19a539d: `relic run` now shows the backend's error message, such as "Environment not found", instead of the generic "Server Error". When the environment is missing, it also explains how to create it or pick an existing one.

## 0.9.4

### Patch Changes

- Fix `relic upgrade` upgrading the wrong copy when multiple global installs exist (npm vs bun). Detect install method from the running binary and warn when PATH has duplicates.

## 0.9.3

### Patch Changes

- Use withrelic.com for docs links, install URLs, and production fallbacks.

## 0.9.2

### Patch Changes

- 0d14cec: Isolate dev and production data paths: when DEV=true, all config/session/password/cache files use ~/.config/relic-dev/ and keychain service uses com.relic.tui.dev
- 0d14cec: Fix editor not deleting secrets that were removed before saving

## 0.9.1

### Patch Changes

- ace257c: Isolate dev and production data paths: when DEV=true, all config/session/password/cache files use ~/.config/relic-dev/ and keychain service uses com.relic.tui.dev

## 0.9.0

### Minor Changes

- 1ff1b4c: Add `relic version` and `relic upgrade` commands, redesign CLI help output, and show version/plan in TUI status bar

## 0.8.0

### Minor Changes

- Add machine identity with service accounts and OIDC trust policies.
  - **Service accounts** for passwordless CI/CD — single `RELIC_SERVICE_TOKEN` replaces `RELIC_API_KEY` + `RELIC_PASSWORD`
  - **OIDC trust policies** for GitHub Actions and GitLab CI — verify CI platform identity with `--github org/repo` or `--gitlab group/project`
  - **Dashboard management** — list, revoke service accounts, and configure OIDC policies from the web
  - **CLI commands** — `relic service-account create`, `list`, `revoke`
  - **MCP server** — service token support and tool annotations (`readOnlyHint`, `destructiveHint`)
  - **HKDF-SHA256** key derivation for service account tokens (no master password needed)
  - API key + master password in CI is now deprecated — use service accounts instead

## 0.7.0

### Minor Changes

- 08bf115: Add built-in MCP server for AI assistants. Run `relic mcp` to start a stdio-based Model Context Protocol server that integrates with Cursor, Claude Code, Codex, Zed, OpenCode, and Claude Desktop.

  Available tools:
  - `whoami` — show the authenticated user
  - `list-projects` — list all projects with environments and folders
  - `list-secrets` — list secret key names, scopes, and types (never values)
  - `get-current-project` — read project config from relic.toml
  - `run-with-secrets` — run a command with secrets injected as environment variables

  Secret values are never exposed to the AI. The server inherits Relic's client-side encryption model — `list-secrets` returns names only, and `run-with-secrets` returns command output only.

## 0.6.7

### Patch Changes

- Skip redundant keychain write to eliminate second macOS password prompt

## 0.6.6

### Patch Changes

- Fix TUI stdin Buffer crash, cache keychain password to avoid repeated macOS prompts, and resolve web migration issues

## 0.6.5

### Patch Changes

- Fix TUI crash in compiled binary caused by Buffer stdin data and Windows release packaging

## 0.6.4

### Patch Changes

- Enable TUI in compiled binary by patching OpenTUI native lib resolution and bundling libopentui alongside the binary

## 0.6.3

### Patch Changes

- Fix CLI binary compilation to bundle TUI and resolve argon2 native module error

## 0.6.2

### Patch Changes

- Replace native argon2 with hash-wasm (pure WASM) to fix compiled binary crashes. Same argon2id algorithm, identical output.

## 0.6.1

### Patch Changes

- Fix argon2 native addon crash by building standalone binaries on native platform runners instead of cross-compiling from Linux.

## 0.6.0

### Minor Changes

- 3b40735: Distribute compiled binaries via npm using platform-specific optional dependencies. Users can now install with `npm install -g relic` without needing Bun.

## 0.5.0

### Minor Changes

- d6fe498: Distribute compiled binaries via npm using platform-specific optional dependencies. Users can now install with `npm install -g relic` without needing Bun.

### Patch Changes

- 5b43d8f: Fix TUI onboarding by checking the stored master password against the authenticated account before entering the home screen, and route missing-key accounts back through password setup.

## 0.4.4

### Patch Changes

- 30a83d0: Fix TUI onboarding by checking the stored master password against the authenticated account before entering the home screen, and route missing-key accounts back through password setup.
- 3fdbaf3: Update Relic pricing copy in the CLI/TUI to match the lower Pro plan and add-on costs.

## 0.4.3

### Patch Changes

- ca35e4f: Fix the bare CLI launch path by loading the TUI reliably in source runs and waiting for the async command action to finish.

## 0.4.2

### Patch Changes

- 4adddb3: Fix the published CLI runtime by bundling the TUI correctly, preserving async imports in the bundle, and normalizing bad localhost device auth URLs.

## 0.4.1

### Patch Changes

- ec58413: Fix npm publish by bundling workspace dependencies with bun build

## 0.4.0

### Minor Changes

- [#37](https://github.com/heycupola/relic/pull/37) [`3bc478e`](https://github.com/heycupola/relic/commit/3bc478e4cca4875bb0f1189922dff7a5de69c1f1) Thanks [@icanvardar](https://github.com/icanvardar)! - ### Initial Public Release
  - Zero-knowledge secret management with end-to-end encryption
  - `relic run` — inject secrets as environment variables into any command
  - `relic init` — initialize Relic for a project
  - `relic login` / `relic logout` — device authentication flow
  - `relic projects` — list and manage projects
  - `relic whoami` — show current authenticated user
  - Interactive TUI for browsing and managing secrets
  - Scoped secrets support (client, server, shared) with folder organization
  - API key support for CI/CD pipelines
  - Cross-platform: macOS (ARM/x64), Linux (x64), Windows (x64)
  - Available via npm, Homebrew, and standalone binaries
