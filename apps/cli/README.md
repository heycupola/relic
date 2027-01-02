# Relic CLI

Use the same end-to-end encrypted project from your terminal and your coding agent. `relic run` starts a program with its environment. `relic mcp` exposes tools to an agent over stdio.

## Installation

See the [installation guide](https://docs.withrelic.com/introduction#installation) for prebuilt binaries. To run from source, see [Development](#development).

## Commands

| Command                        | Description                                                     |
| ------------------------------ | --------------------------------------------------------------- |
| `relic`                        | Launch the TUI (default)                                        |
| `relic login`                  | Authenticate via device code flow                               |
| `relic logout`                 | Clear session, cached keys, password, and private key           |
| `relic whoami`                 | Show current user (name, email, plan); exits 1 if not logged in |
| `relic unlock`                 | Unlock this device with another one, a password, or a code      |
| `relic device`                 | List, approve, or deny devices that wait to be unlocked         |
| `relic password`               | Set, change, reset, or unlock your master password              |
| `relic recovery`               | Make, check, or remove the recovery code of your account        |
| `relic projects`               | List projects with environments and folders                     |
| `relic project`                | Create, rename, archive, or move a project                      |
| `relic org`                    | List organization projects and give members access              |
| `relic environment`            | Create, rename, or delete a project environment                 |
| `relic folder`                 | Create, rename, or delete a folder in an environment            |
| `relic init`                   | Create `relic.toml` and `.relic/` (with its own `.gitignore`)   |
| `relic run`                    | Run a command with secrets injected                             |
| `relic shell`                  | Open a subshell with secrets loaded                             |
| `relic import`                 | Import secrets from a file or provider                          |
| `relic export`                 | Write an environment to a `.env` file or JSON                   |
| `relic push`                   | Sync secrets to a deploy platform                               |
| `relic check`                  | Check required keys exist (names only)                          |
| `relic guard scan`             | Scan for leaked secrets and dotenv files                        |
| `relic guard install`          | Add a pre-commit hook that runs the guard                       |
| `relic guard uninstall`        | Remove the guard pre-commit hook                                |
| `relic scan logs`              | Scan a log file or stdin for leaked secret values               |
| `relic scan github`            | Scan a GitHub repo's commits and Actions logs for leaks         |
| `relic secrets`                | List, set, get, or delete secrets                               |
| `relic browser install`        | Write the browser extension native hosts                        |
| `relic browser uninstall`      | Remove the browser extension native hosts                       |
| `relic history`                | List previous versions of a secret (values masked)              |
| `relic rollback`               | Restore a previous version or a deleted secret                  |
| `relic rotation`               | Check secret age and manage rotation policies                   |
| `relic rotate`                 | Create a new credential at its provider and replace the secret  |
| `relic service-account create` | Create a service account (CI/CD token, optional OIDC policy)    |
| `relic service-account list`   | List service accounts for a project                             |
| `relic service-account revoke` | Revoke a service account by `--name` or `--id`                  |
| `relic mcp`                    | Configure key checks, reviewed runs, or the original MCP tools  |
| `relic upgrade`                | Upgrade via Homebrew, npm, Bun, or the `curl` install script    |
| `relic version`                | Print the installed version                                     |
| `relic theme`                  | Show or choose the theme of the TUI                             |
| `relic telemetry status`       | Show telemetry status                                           |
| `relic telemetry enable`       | Enable telemetry                                                |
| `relic telemetry disable`      | Disable telemetry                                               |

### `relic unlock` and `relic device`

A signed-in device can read secrets once it has your master password or your private key in its keychain. After `relic login`, Relic asks how to unlock a new device. To do it later, run `relic unlock`:

```bash
relic unlock                  # asks how
relic unlock --device         # get the key from another device or a browser
relic unlock --recovery-code  # use your recovery code
```

`--device` shows a code and opens a page for it. Enter the code there, or run `relic device approve` on a device that is unlocked. The private key is encrypted for the waiting device, and the code never reaches the server. A request lasts 10 minutes.

| Command                                | Output with `--json`                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `relic unlock --device`                | `{"status":"waiting","code","url","expiresAt"}`, then `{"status":"unlocked"}`, one per line |
| `relic unlock --recovery-code --stdin` | `{"status":"unlocked"}`                                                                     |
| `relic device list`                    | `{"devices":[{"id","name","createdAt","expiresAt"}]}`                                       |
| `relic device deny <id>`               | `{"status":"denied"}`                                                                       |

Times are milliseconds since 1970. `--no-open` keeps the browser closed. `relic device approve` needs a person at a terminal, or a confirmation in Relic Desktop.

A device without a keychain can't stay unlocked: Relic asks for the master password in a terminal when a command needs it.

### `relic recovery` and `relic password reset`

A recovery code opens your secrets when you have forgotten your master password. It is made on your device and shown once. Relic stores only a copy of your private key that the code opens, never the code.

```bash
relic recovery create                    # shows the code, then asks for two of its groups
relic recovery check                     # does the code that you kept still work?
relic recovery status                    # what can open your secrets besides the master password
relic recovery remove
relic password reset                     # with the keys on this device
relic password reset --recovery-code     # with the code
```

- An account has one code. A new one replaces the old one only after you have typed two of its groups back. If you stop before that, the new code doesn't work and the old one still does.
- `create`, `remove` and `password reset` without a code need a person at a terminal. They are refused in CI, in a pipe, and with `RELIC_API_KEY` or `RELIC_SERVICE_TOKEN`.
- A reset keeps your secrets, your recovery code and your passkeys. Your other devices need the new password: run `relic password unlock` there.
- Rotating your encryption keys removes the recovery code. Make a new one afterwards.
- `relic password set` offers to make a code when it has created your first keys.
- If you lose every way to open your keys, nobody can recover your secrets.

For scripts, a code is read from stdin and never from an argument:

```bash
relic recovery check --stdin --json < code.json          # {"recoveryCode":"..."} or one line
relic password reset --recovery-code --stdin --json < reset.json
# {"newPassword":"...","recoveryCode":"..."}
```

The JSON error codes are `recovery_code_invalid` (a typing mistake), `recovery_code_wrong`, `no_recovery_code`, `password_required` (this device can't open the keys) and `approval_required` (needs a person).

### `relic run`

```bash
relic run -e <environment> [options] -- <command>
```

| Flag                | Description                                                   |
| ------------------- | ------------------------------------------------------------- |
| `-e, --environment` | Environment name (required unless pinned by a profile)        |
| `--profile <name>`  | Inject only the keys mapped by this profile in `relic.toml`   |
| `--personal`        | Apply private vault links for this development selection      |
| `-f, --folder`      | Folder name                                                   |
| `-s, --scope`       | `client`, `server`, or `shared`                               |
| `-p, --project`     | Project ID (overrides `RELIC_PROJECT_ID` and `relic.toml`)    |
| `--inherit-env`     | Inherit parent variables except `RELIC_*` and `_RELIC_*`      |
| `--db-lease <id>`   | Create a temporary PostgreSQL role from a personal vault item |
| `--ttl <duration>`  | Lifetime for `--db-lease` (e.g. `1h`, between `1s` and `24h`) |

```bash
relic run -e production -- npm run deploy
relic run -e staging -f database -- ./migrate.sh
relic run -e production -s client -- npm run build
relic run -e production --inherit-env -- npm run build
relic run --db-lease ITEM_ID --ttl 1h -- npm run migrate
```

- Options after the command name belong to the command (`relic run -e prod node -e "..."` works). Use `--` to make the boundary explicit.
- `relic.toml` is optional when `-p` or `RELIC_PROJECT_ID` is set.
- By default the command gets the selected secrets and a [platform-specific allowlist](../../packages/runner/README.md#environment-isolation) of system variables. With `--inherit-env`, secrets still take precedence.
- A missing command or a runner launch error returns `127`. Authentication, configuration, and decryption errors return `1`.
- `--db-lease` requires an unexpired personal `database` item and `--ttl`. Relic creates a temporary PostgreSQL role, injects its URL as `DATABASE_URL`, and drops the role when the command exits; see [database leases](https://github.com/heycupola/relic/blob/canary/docs/connect.md#short-lived-database-leases).
- After launch, the command's own status applies. On Unix the parent can distinguish a terminating signal from a normal exit. Bash and Zsh display `128 + N` for signal `N`.

### `relic shell`

```bash
relic shell -e <environment> [options]
```

Accepts the same flags as `relic run`, plus `--force` to open a nested shell. The shell sets `RELIC_SHELL=1` and `RELIC_ENVIRONMENT`, plus `RELIC_PROJECT_ID`, `RELIC_FOLDER`, and `RELIC_SCOPE` when available. Type `exit` to leave. On macOS and Linux the shell replaces the CLI, so Relic prints no message when the shell exits.

```bash
relic shell -e development
```

### `relic mcp`

Choose one command for your MCP client to launch. The restricted modes require a local `relic login` and a linked `relic.toml`. They bind to that project at startup, with the `development` root as the default.

```bash
relic mcp --mode check
relic mcp --mode review -e development -f api
```

- `check` exposes only `check-keys`. The names-only API answers whether requested keys exist. The result contains `ok`, `checked`, and `missing`. In a directory without `relic.toml` the server starts anyway, and the tool answers with the next step.
- `review` adds `run-with-secrets`. Each request needs an explicit list of keys and fresh local approval before Relic loads their values. The process receives the selected values plus a small set of system variables. Both output streams are discarded.
- Without `--mode`, the original tools remain available. Each `run-with-secrets` request needs local approval by default (`--approval ask`). `--approval session` also lets you reuse an approval for the exact request, and `--approval off` runs commands without asking. No setting changes the original output policy.

See the [tool schemas](https://docs.withrelic.com/development/mcp) and [example project](../../examples/agent-handoff).

### `relic import`

```bash
relic import [source] -e <environment> [options]
```

`source` is a `.env` or `.json` path (default `.env`), `-` for stdin, or `doppler`, `infisical`, `vercel`, `1password`. Values are encrypted locally and uploaded through the same bulk mutation as the TUI editor. The plan lists names only.

| Flag                | Description                                    |
| ------------------- | ---------------------------------------------- |
| `-e, --environment` | Environment name (required)                    |
| `-f, --folder`      | Folder name                                    |
| `-s, --scope`       | Default scope: `client`, `server`, or `shared` |
| `-p, --project`     | Project ID (overrides `relic.toml`)            |
| `--overwrite`       | Replace existing secrets                       |
| `--skip-existing`   | Keep existing secrets                          |
| `--dry-run`         | Print the plan only                            |

```bash
relic import -e development --dry-run
relic import doppler -e production --doppler-project web --doppler-config prd
cat secrets.json | relic import - -e staging --skip-existing
```

See the [importing guide](https://docs.withrelic.com/guides/importing) for all sources and flags.

### `relic export`

```bash
relic export -e <environment> [options]
```

Decrypts an environment and all its folders on your device and writes them as dotenv text to stdout, or to a file with `--output`. Files are created with `0600` permissions and are not encrypted.

| Flag                | Description                                                        |
| ------------------- | ------------------------------------------------------------------ |
| `-e, --environment` | Environment name (required)                                        |
| `-f, --folder`      | Export one folder                                                  |
| `-s, --scope`       | Scope filter: `client`, `server`, or `shared`                      |
| `-p, --project`     | Project ID (overrides `relic.toml`)                                |
| `-o, --output`      | Write to a file instead of stdout                                  |
| `--grant`           | Access grant for a protected environment                           |
| `--json`            | JSON with each secret's type, scope, and folder                    |
| `-y, --yes`         | Skip the prompts before printing to a terminal or replacing a file |

### `relic push`

```bash
relic push -e <environment> --target <vercel|cloudflare|github|fly> [options]
```

| Flag                | Description                                           |
| ------------------- | ----------------------------------------------------- |
| `-e, --environment` | Environment name (required)                           |
| `-t, --target`      | `vercel`, `cloudflare`, `github`, or `fly` (required) |
| `-f, --folder`      | Folder name                                           |
| `-s, --scope`       | Comma separated: `client`, `server`, `shared`         |
| `-p, --project`     | Project ID (overrides `relic.toml`)                   |
| `--dry-run`         | Print the plan (names only) and exit                  |
| `--prune`           | Delete platform secrets that are not in Relic         |
| `-y, --yes`         | Skip confirmation (required in CI)                    |

Platform adapters live in `lib/push/`. Each implements `PlatformAdapter` (`list`, `upsert`, `delete`, optional `validate`) and is registered in `lib/push/index.ts`. Values are sent to platform APIs in memory or to platform CLIs on stdin, never as arguments or temp files.

```bash
relic push -e production --target vercel --dry-run
relic push -e staging --target cloudflare --wrangler-env staging
relic push -e production --target github --github-env production --yes
```

### `relic rotate`

```bash
relic rotate <key> --provider <stripe|aws|postgres> -e <environment> [options]
```

Creates a replacement credential at the provider, stores it encrypted as a new secret version, optionally pushes the environment, and revokes the old credential only after confirmation. Rotation runs locally: values are decrypted and generated in memory, never printed, and never passed as process arguments.

| Flag                   | Description                                                            |
| ---------------------- | ---------------------------------------------------------------------- |
| `--provider`           | `stripe`, `aws`, or `postgres` (required)                              |
| `-e, --environment`    | Environment name (required)                                            |
| `-f, --folder`         | Folder name                                                            |
| `-p, --project`        | Project ID (overrides `relic.toml`)                                    |
| `--push`               | Push to `[push] targets` in `relic.toml` after saving                  |
| `--push-target <name>` | Push to this target after saving (repeatable or comma separated)       |
| `-y, --yes`            | Confirm revoking the old credential without prompting (required in CI) |
| `--stripe-key-name`    | Stripe key name (defaults to `relic-<key>`)                            |
| `--stripe-key-id`      | Existing Stripe API key ID to revoke                                   |
| `--stripe-permissions` | Comma-separated Stripe permissions for the new key                     |
| `--stripe-context`     | Stripe account ID for `Stripe-Context`                                 |
| `--aws-user-name`      | IAM user name (defaults to the caller)                                 |
| `--aws-region`         | AWS signing region for custom endpoints (global IAM uses `us-east-1`)  |
| `--postgres-role`      | PostgreSQL role name (defaults to the user in the secret URL)          |

Provider adapters live in `lib/rotate/`. Each implements `RotationAdapter` (`create`, `revoke`, optional `discard`) and is registered in `lib/rotate/index.ts`. See the [automatic rotation guide](https://docs.withrelic.com/guides/automatic-rotation) for provider credentials, secret value formats, and required permissions.

```bash
relic rotate STRIPE_KEY --provider stripe -e production --stripe-key-name payments-key --push
relic rotate AWS_CREDENTIALS --provider aws -e production --aws-user-name app-user
relic rotate DATABASE_URL --provider postgres -e production
```

### `relic check`

```bash
relic check -e <environment> [options]
```

Compares required key names with the secrets in an environment. Never fetches or decrypts values. Required keys come from `.env.example`, `.env.sample`, and `.env.template` next to `relic.toml` (or `--from`), plus `--scan`. Exits `1` when a required key is missing.

| Flag                | Description                                                      |
| ------------------- | ---------------------------------------------------------------- |
| `-e, --environment` | Environment name (required)                                      |
| `-f, --folder`      | Folder name                                                      |
| `-s, --scope`       | `client`, `server`, or `shared`                                  |
| `-p, --project`     | Project ID (overrides `relic.toml`)                              |
| `--from <file>`     | Read required keys from a file instead of the templates (repeat) |
| `--scan [paths...]` | Scan JS/TS/Python sources for env reads                          |
| `--ignore <keys>`   | Keys to skip, comma-separated, `*` wildcards (repeat)            |
| `--compare <env>`   | Show key names that exist in only one environment                |
| `--strict`          | Also fail on unused keys and `--compare` differences             |
| `--json`            | Machine-readable output                                          |

```bash
relic check -e production --scan src
relic check -e staging --compare production
```

### `relic secrets`

```bash
relic secrets -e <environment> [options]                  # List names only
relic secrets set <KEY> -e <environment> [options]        # Value from stdin or hidden prompt
relic secrets get <KEY> -e <environment> [options]        # Decrypt locally and print
relic secrets delete <KEY> -e <environment> [options]     # Delete after confirmation
```

All four accept `-e, --environment`, `-f, --folder`, `-s, --scope`, and `-p, --project`. The listing action supports `--profile` and `--json`. `set` never accepts the value as an argument; pipe it or enter it at the hidden prompt. `get` prints the raw value when piped and asks for confirmation on a terminal unless `-y, --yes` is passed; `--json` returns the value with its metadata. `delete` asks for confirmation unless `-y, --yes` is passed, which is required in non-interactive shells.

```bash
printf '%s' "$STRIPE_KEY" | relic secrets set STRIPE_KEY -e production -s server
VALUE=$(relic secrets get DATABASE_URL -e production -f database)
relic secrets delete OLD_TOKEN -e staging --yes
```

### `relic guard`

```bash
relic guard scan [paths...] [--staged | --range <rev-range>] [options]
```

| Flag                  | Description                                                  |
| --------------------- | ------------------------------------------------------------ |
| `--staged`            | Scan staged content from the git index                       |
| `--range <rev-range>` | Scan lines added in a commit range                           |
| `-e, --environment`   | Environment whose values to match (repeatable, default: all) |
| `-p, --project`       | Project ID (overrides `relic.toml`)                          |
| `--min-length`        | Skip secret values shorter than this (default: `8`)          |
| `--no-values`         | Only check for dotenv files                                  |
| `--require-values`    | Fail when secret values can't be loaded                      |
| `--json`              | Print results as JSON                                        |

Flags committed or staged dotenv files and exact occurrences of decrypted secret values. Matching runs locally with an Aho-Corasick automaton; findings show the key name, file, line, and a masked preview only. Exits `1` on findings and `2` on errors. Skip a line with a `relic-guard-ignore` comment or paths with `.relicguardignore` (gitignore syntax).

### `relic scan`

Check CI logs and GitHub for the values of your Relic secrets. Matching runs locally; findings report only key names and line numbers, never values. On a hit, the command prints a **rotate now** hint naming the key and `relic rotation`.

```bash
relic scan logs <file|-> [options]
relic scan github --repo <owner/name> [options]
relic scan --agents [--json]
```

| Flag                       | Description                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `--repo <owner/name>`      | GitHub repository to scan (required for `scan github`)                                 |
| `-e, --environment <name>` | Environment whose values to match (repeatable, default: `RELIC_ENVIRONMENT`, then all) |
| `-p, --project <id>`       | Project ID (overrides `relic.toml`)                                                    |
| `--min-length <n>`         | Skip secret values shorter than this (default: `8`)                                    |
| `--commits <n>`            | Recent commits to scan (default: `30`; `0` skips commits)                              |
| `--runs <n>`               | Recent Actions workflow runs to scan (default: `10`; `0` skips logs)                   |
| `--json`                   | Print results as JSON                                                                  |

`relic scan logs` reads a file, or `-` for stdin. Without `-e`, it uses `RELIC_ENVIRONMENT` (set by `relic shell`) and otherwise every environment you can access. `relic scan github` checks lines added in recent commits and downloads recent Actions workflow logs using `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token`; secret values are never sent to GitHub. Both commands exit `0` when clean, `1` on findings, and `2` on errors or when secret values can't be loaded.

```bash
relic scan logs ci.log
cat ci.log | relic scan logs -
relic scan logs build.log -e production --json
relic scan github --repo heycupola/fono --commits 50 --runs 20 -e production
```

`relic scan --agents` lists the `.env` and key files a coding agent could open from this directory. It prints no values or variable names and needs no sign-in. It exits `0` when there are none, `1` when it finds a file, and `2` on errors.

### `relic usage`

```bash
relic usage [-p <id>] [--json]
relic usage key <key> | app <app> | unread | quiet
relic usage confirm <app> <active|quiet>
relic usage retire <app> [--dry-run] [--include-shared] [--yes]
relic usage recording <on|off> [--delete-records] [--yes]
```

Shows which apps read which keys, which keys nobody read for 60 days, and which apps went quiet. `retire` revokes the service accounts that only this app used and goes through the keys that only it read. Relic records key names per app and day, never values, commands, paths or output. See [the docs](https://docs.withrelic.com/guides/usage).

### `relic agent log`

```bash
relic agent log [--limit <n>] [-p <id>] [--json]
```

Lists what coding agents asked to run in the project, with key names, the policy entry and the result. Commands are never recorded, because their arguments can contain secrets.

### `relic agent passes` and `relic agent end`

```bash
relic agent passes [--json]
relic agent end [pass] [--json]
```

A job pass lets an agent run a few commands of the agent policy several times after one approval, until its time or its runs are over. `passes` lists the active ones on this computer, and `end` ends them and stops their commands. See [the docs](https://docs.withrelic.com/guides/coding-agents#approve-a-whole-job).

### `relic agent receipts` and `relic agent verify`

```bash
relic agent receipts [pass] [--json]
relic agent verify [file] [--key <fingerprint...>] [--json]
```

Relic signs a receipt when you approve a job pass and when it ends, with the key names and the result of each run. `receipts` lists or exports them, and `verify` checks them without a network. See [the docs](https://docs.withrelic.com/guides/coding-agents#keep-a-receipt-of-the-job).

### `relic agent suggest`

```bash
relic agent suggest [--diff] [--json]
```

Compares `[[agent.commands]]` in `relic.toml` with what agents asked for in the last 30 days, and proposes a smaller policy as a diff. It changes nothing by itself and suggests nothing from fewer than 20 requests. Relic sees which keys a command was given, not which ones it read.

### `relic policy check`

```bash
relic policy check --base <ref> [--head <ref>] [--reviewer <login>] [--json]
```

Finds out whether a change to any `relic.toml` lets coding agents do more. It needs no login. It exits `0` when it doesn't, `2` when it does, and `1` when the check failed or a policy isn't valid. For GitHub Actions, see [the docs](https://docs.withrelic.com/guides/coding-agents#check-policy-changes-in-a-pull-request).

### `relic agent guard`

The `PreToolUse` hook of the [Claude Code plugin](../../plugins/claude-code). It reads one event as JSON from stdin and refuses calls that read a `.env` or key file, and searches of a folder that would reach one. It also refuses the commands that a person has to run, such as `relic recovery create` and `relic password reset`, and the terminal UI. A refused search names the options that leave those files out. A script can still open the file; see [what the hook doesn't stop](https://docs.withrelic.com/guides/coding-agents#limits-of-the-hook).

### `relic theme`

```bash
relic theme [id] [--mode <auto|dark|light>] [--json]
```

Shows the theme of the TUI and lists the others, or saves a new choice in `tui.json` in the [config directory](../../packages/auth/README.md#storage). See the [themes page](https://docs.withrelic.com/configuration/themes).

### `relic browser`

```bash
relic browser install [--extension-id <id>]
relic browser uninstall
```

Writes both native host wrappers and manifests (`com.withrelic.browser_host` and `com.withrelic.browser_fill`) for Chrome, Chromium, Brave and Edge on macOS and Linux, or `.bat` wrappers, manifests and per-browser registry entries on Windows. Without `--extension-id` it uses the Chrome Web Store ID `mbofjldndffjneofkdkelbgbcneijleb`. Pass `--extension-id <id>` for an unpacked build. `relic browser uninstall` removes both hosts. Wrapper files are mode `700` on macOS and Linux, and the command prints every path and registry key it writes.

## Configuration

`relic.toml` in project root:

```toml
project_id = "<uuid>"

# Optional: keys relic check should skip
[check]
ignore = ["NODE_ENV", "PORT"]

# Optional, used by relic guard
[guard]
allow = ["test/.env.test"]  # dotenv files that may be committed
min_length = 8

# Optional, used by relic rotate --push
[push]
targets = ["vercel", "github"]
```

Created by `relic init`. The CLI walks up from the current directory to find it.

## Runner (FFI)

`relic run` and `relic shell` load the [Rust runner](../../packages/runner/README.md) through Bun FFI (`dlopen`). The runner builds a clean environment and applies the CLI's overrides.

The first successful `relic run` after a successful `relic login` sends one anonymous `cli_first_run_completed` event with the elapsed `duration_ms` only, when telemetry is enabled. It never includes secret names or values.

- **macOS and Linux:** `runWithEnv` flushes queued telemetry before the runner calls `exec`. The command replaces the native CLI, keeps its PID, and receives signals directly. Code after the call runs only on launch failure.
- **Windows:** The runner starts a child and waits for it. When the FFI call returns, Rust clears its `Zeroizing` strings and the CLI clears its FFI buffers.

The command and its descendants can read injected values. `relic run` and `relic shell` don't redact output. MCP uses a separate subprocess path.

## Caching

The session-mode project cache lives in `.relic/cache.db` next to `relic.toml`, or `cache/<project-id>.db` under the [user config directory](../../packages/auth/README.md#storage) when there is no `relic.toml`. `.relic/` gets a `.gitignore` containing `*`. Service token and API key modes fetch fresh secret values. API key mode can still use the separate user key cache.

**Cached data:** environment/folder ID mappings, encrypted secrets, encrypted project key.

**Invalidation:** on each `relic run`, the CLI compares local `lastCachedAt` against the backend `updatedAt`. Stale cache triggers a fresh fetch. Key rotation invalidates all caches.

Scope filtering (`--scope`) is applied locally against cached data.

## CI/CD

Use a **service account** (recommended). Create one, store the token in your CI secret storage, and set it as `RELIC_SERVICE_TOKEN`:

```bash
relic service-account create --name "ci-deploy" --github myorg/myrepo --branch main
```

| Variable              | Description                                                                 |
| --------------------- | --------------------------------------------------------------------------- |
| `RELIC_SERVICE_TOKEN` | Service account token; handles authentication and decryption                |
| `RELIC_OIDC_TOKEN`    | OIDC token (requested automatically in GitHub Actions; GitLab: `id_tokens`) |

### GitHub Actions

```yaml
permissions:
  id-token: write # only needed with an OIDC policy
  contents: read

steps:
  - uses: actions/checkout@v4

  - uses: heycupola/relic@main
    with:
      service-token: ${{ secrets.RELIC_SERVICE_TOKEN }}
      oidc: true # verifies id-token: write for OIDC service accounts
      profile: app # profile from relic.toml
      environment: production # omit if the profile pins an environment
      command: npm run deploy # runs through `relic run`
```

Omit `command` to only install Relic and export `RELIC_SERVICE_TOKEN` for later steps. Service accounts still need `service-token` for decryption; OIDC adds identity verification. See the [CI/CD guide](https://docs.withrelic.com/guides/ci-cd-integration#github-actions).

### GitLab CI

```yaml
deploy:
  id_tokens: # only needed with an OIDC policy (--gitlab)
    RELIC_OIDC_TOKEN:
      aud: relic
  script:
    - relic run -e production -- npm run deploy
  variables:
    RELIC_SERVICE_TOKEN: $RELIC_SERVICE_TOKEN
```

### API key + password (deprecated)

`RELIC_API_KEY` + `RELIC_PASSWORD` (+ optional `RELIC_PROJECT_ID`) still work but put your master password into CI. Migrate to service accounts.

### Self-hosted / development

`RELIC_CONVEX_URL`, `RELIC_CONVEX_SITE_URL`, and `RELIC_SITE_URL` override the server URLs. The generic `CONVEX_URL` / `CONVEX_SITE_URL` / `SITE_URL` names are no longer read.

## Structure

```text
├── index.ts            # Entry point (commander setup)
├── commands/
│   ├── browser.ts      # relic browser install/uninstall
│   ├── guard.ts        # relic guard scan/install/uninstall
│   ├── scan.ts         # relic scan logs/github
│   ├── init.ts         # relic init
│   ├── login.ts        # relic login
│   ├── logout.ts       # relic logout
│   ├── whoami.ts       # relic whoami
│   ├── unlock.ts       # relic unlock
│   ├── device.ts       # relic device list/approve/deny
│   ├── projects.ts     # relic projects
│   ├── run.ts          # relic run
│   ├── history.ts      # relic history and rollback
│   ├── rotation.ts     # relic rotation status/set/clear
│   ├── rotate.ts       # relic rotate
│   ├── service-account.ts # relic service-account
│   ├── upgrade.ts      # relic upgrade
│   ├── shell.ts        # relic shell
│   ├── import.ts       # relic import
│   ├── export.ts       # relic export
│   ├── push.ts         # relic push
│   ├── check.ts        # relic check
│   ├── theme.ts        # relic theme
│   └── telemetry.ts    # relic telemetry
├── lib/
│   ├── api.ts          # Convex API client, secret export
│   ├── browser-host-install.ts # Native host wrappers, manifests and registry entries
│   ├── check.ts        # relic check report building and output
│   ├── cli.ts          # Shared messages, auth/error helpers
│   ├── config.ts       # relic.toml loading/saving
│   ├── env.ts          # Filter parent variables before injection
│   ├── env-keys.ts     # Env template parsing and source scanning
│   ├── ui.ts           # Status lines, tables, trees, and key-value lists for all output
│   ├── help.ts         # Help screen for the root and every subcommand
│   ├── guard/          # Leak guard: git sources, matcher, ignores, hooks
│   ├── scan/           # Log and GitHub scanning: text matcher, zip logs, GitHub API
│   ├── telemetry.ts    # Sanitized error tracking, flush before exit or exec
│   ├── crypto.ts       # Secret encryption/decryption helpers
│   ├── import-plan.ts  # Import plan, conflict handling, batched upload
│   ├── import-sources.ts # File, stdin, and provider readers for relic import
│   ├── oidc.ts         # CI OIDC token resolution
│   ├── push/           # relic push plan, adapters (vercel, cloudflare, github, fly)
│   ├── rotate/         # relic rotate adapters (stripe, aws, postgres) and orchestration
│   └── types.ts        # SecretScope type
├── mcp/
│   ├── agent.ts        # Pinned targets, key selection, reviewed environment
│   ├── approval.ts     # Operator prompts and session approvals
│   ├── server.ts       # relic mcp (MCP tools)
│   └── run-command.ts  # Discard or redact output, enforce timeouts
├── ffi/
│   ├── bridge.ts       # RunnerBridge FFI wrapper
│   ├── helper.ts       # Library loading (dlopen)
│   └── constants.ts    # URLs
└── helpers/
    └── cache.ts        # SQLite cache
```

## Development

Install dependencies from the repository root with `bun install`. From `apps/cli`, build the runner with Rust and start the CLI in development mode:

```bash
bun run build:runner
DEV=true bun run index.ts --help
DEV=true RELIC_SMOKE_PARENT_ONLY=1 bun scripts/runner-smoke.ts
```
