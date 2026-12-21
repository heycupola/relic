# Relic CLI

Use the same end-to-end encrypted project from your terminal and your coding agent. `relic run` starts a program with its environment. `relic mcp` exposes tools to an agent over stdio.

## Installation

See the [installation guide](https://docs.withrelic.com/introduction#installation) for prebuilt binaries. To run from source, see [Development](#development).

## Commands

| Command                        | Description                                                     |
| ------------------------------ | --------------------------------------------------------------- |
| `relic`                        | Launch the TUI (default)                                        |
| `relic login`                  | Authenticate via device code flow                               |
| `relic logout`                 | Clear session, cached keys, and password                        |
| `relic whoami`                 | Show current user (name, email, plan); exits 1 if not logged in |
| `relic projects`               | List projects with environments and folders                     |
| `relic init`                   | Create `relic.toml` and `.relic/` (with its own `.gitignore`)   |
| `relic run`                    | Run a command with secrets injected                             |
| `relic shell`                  | Open a subshell with secrets loaded                             |
| `relic import`                 | Import secrets from a file or provider                          |
| `relic push`                   | Sync secrets to a deploy platform                               |
| `relic check`                  | Check required keys exist (names only)                          |
| `relic guard scan`             | Scan for leaked secrets and dotenv files                        |
| `relic guard install`          | Add a pre-commit hook that runs the guard                       |
| `relic guard uninstall`        | Remove the guard pre-commit hook                                |
| `relic secrets`                | List secret names in an environment                             |
| `relic history`                | List previous versions of a secret (values masked)              |
| `relic rollback`               | Restore a previous version or a deleted secret                  |
| `relic rotation`               | Check secret age and manage rotation policies                   |
| `relic service-account create` | Create a service account (CI/CD token, optional OIDC policy)    |
| `relic service-account list`   | List service accounts for a project                             |
| `relic service-account revoke` | Revoke a service account by `--name` or `--id`                  |
| `relic mcp`                    | Configure key checks, reviewed runs, or the original MCP tools  |
| `relic upgrade`                | Upgrade via Homebrew, npm, Bun, or the `curl` install script    |
| `relic version`                | Print the installed version                                     |
| `relic telemetry status`       | Show telemetry status                                           |
| `relic telemetry enable`       | Enable telemetry                                                |
| `relic telemetry disable`      | Disable telemetry                                               |

### `relic run`

```bash
relic run -e <environment> [options] -- <command>
```

| Flag                | Description                                                |
| ------------------- | ---------------------------------------------------------- |
| `-e, --environment` | Environment name (required)                                |
| `-f, --folder`      | Folder name                                                |
| `-s, --scope`       | `client`, `server`, or `shared`                            |
| `-p, --project`     | Project ID (overrides `RELIC_PROJECT_ID` and `relic.toml`) |
| `--inherit-env`     | Inherit parent variables except `RELIC_*` and `_RELIC_*`   |

```bash
relic run -e production -- npm run deploy
relic run -e staging -f database -- ./migrate.sh
relic run -e production -s client -- npm run build
relic run -e production --inherit-env -- npm run build
```

- Options after the command name belong to the command (`relic run -e prod node -e "..."` works). Use `--` to make the boundary explicit.
- `relic.toml` is optional when `-p` or `RELIC_PROJECT_ID` is set.
- By default the command gets the selected secrets and a [platform-specific allowlist](../../packages/runner/README.md#environment-isolation) of system variables. With `--inherit-env`, secrets still take precedence.
- A missing command or a runner launch error returns `127`. Authentication, configuration, and decryption errors return `1`.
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

- `check` exposes only `check-keys`. The names-only API answers whether requested keys exist. The result contains `ok`, `checked`, and `missing`.
- `review` adds `run-with-secrets`. Each request needs an explicit list of keys and fresh local approval before Relic loads their values. The process receives the selected values plus a small set of system variables. Both output streams are discarded.
- Without `--mode`, the original tools remain available. `--approval ask` or `--approval session` adds local confirmation to that tool set; the default is `off`. Neither setting changes the original output policy.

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
```

Created by `relic init`. The CLI walks up from the current directory to find it.

## Runner (FFI)

`relic run` and `relic shell` load the [Rust runner](../../packages/runner/README.md) through Bun FFI (`dlopen`). The runner builds a clean environment and applies the CLI's overrides.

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

  - name: Deploy with secrets
    run: relic run -e production -- npm run deploy
```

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
│   ├── guard.ts        # relic guard scan/install/uninstall
│   ├── init.ts         # relic init
│   ├── login.ts        # relic login
│   ├── logout.ts       # relic logout
│   ├── whoami.ts       # relic whoami
│   ├── projects.ts     # relic projects
│   ├── run.ts          # relic run
│   ├── history.ts      # relic history and rollback
│   ├── rotation.ts     # relic rotation status/set/clear
│   ├── service-account.ts # relic service-account
│   ├── upgrade.ts      # relic upgrade
│   ├── shell.ts        # relic shell
│   ├── import.ts       # relic import
│   ├── push.ts         # relic push
│   ├── check.ts        # relic check
│   └── telemetry.ts    # relic telemetry
├── lib/
│   ├── api.ts          # Convex API client, secret export
│   ├── check.ts        # relic check report building and output
│   ├── cli.ts          # Shared messages, auth/error helpers
│   ├── config.ts       # relic.toml loading/saving
│   ├── env.ts          # Filter parent variables before injection
│   ├── env-keys.ts     # Env template parsing and source scanning
│   ├── guard/          # Leak guard: git sources, matcher, ignores, hooks
│   ├── telemetry.ts    # Sanitized error tracking, flush before exit or exec
│   ├── crypto.ts       # Secret encryption/decryption helpers
│   ├── import-plan.ts  # Import plan, conflict handling, batched upload
│   ├── import-sources.ts # File, stdin, and provider readers for relic import
│   ├── oidc.ts         # CI OIDC token resolution
│   ├── push/           # relic push plan, adapters (vercel, cloudflare, github, fly)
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
