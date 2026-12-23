# Relic

Run your app with end-to-end encrypted environment variables instead of a plaintext `.env` file. The same CLI includes a local MCP server for coding agents.

## Installation

```bash
# npm
npm install -g relic

# Homebrew
brew install heycupola/tap/relic

# Install script (installs to ~/.relic/bin)
curl -fsSL https://withrelic.com/install | bash
```

For a manual install, download the archive for your [platform](#supported-platforms) from [GitHub Releases](https://github.com/heycupola/relic/releases). Keep the executable and its native libraries together.

## Usage

```bash
# Authenticate
relic login

# Create a project and environments in the TUI
relic

# Link the current directory to that project
relic init

# Import an existing .env file
relic import -e production

# Run a command with secrets injected
relic run -e production -- npm run deploy
relic run -e staging -f database -- ./migrate.sh
relic run -e production -s client -- npm run build

# Open a subshell with secrets loaded (type `exit` to leave)
relic shell -e development

# Sync secrets to a deploy platform
relic push -e production --target vercel --dry-run

# Block commits that leak secrets or dotenv files
relic guard install
relic guard scan --staged
```

## Connect a coding agent

In a linked project, configure your client to start `relic mcp --mode check`. For example, add this entry to Cursor’s `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "relic": { "command": "relic", "args": ["mcp", "--mode", "check"] }
  }
}
```

Ask which required keys are missing. The server checks names only. For locally approved commands that return status without logs, switch to `--mode review`. Check `relic mcp --help` for support before connecting. Omitting `--mode` enables a broader set of tools and asks you before each run.

[Client configurations](https://withrelic.com/agents) · [MCP reference](https://docs.withrelic.com/development/mcp)

## Commands

| Command                 | Description                                                                      |
| ----------------------- | -------------------------------------------------------------------------------- |
| `relic`                 | Launch the TUI (default)                                                         |
| `relic login`           | Authenticate via device code flow                                                |
| `relic logout`          | Clear session and cached data                                                    |
| `relic whoami`          | Show current user                                                                |
| `relic projects`        | List projects with environments and folders                                      |
| `relic init`            | Create `relic.toml` for the current project                                      |
| `relic run`             | Run a command with secrets injected                                              |
| `relic shell`           | Open a subshell with secrets loaded                                              |
| `relic import`          | Import secrets from a `.env`/JSON file, Doppler, Infisical, Vercel, or 1Password |
| `relic export`          | Write an environment to a `.env` file or JSON                                    |
| `relic push`            | Sync secrets to Vercel, Cloudflare Workers, GitHub Actions, or Fly.io            |
| `relic check`           | Check that required keys exist in an environment (names only)                    |
| `relic guard scan`      | Scan files, staged changes, or commits for leaked secrets                        |
| `relic guard install`   | Add a pre-commit hook that blocks leaks                                          |
| `relic guard uninstall` | Remove the guard pre-commit hook                                                 |
| `relic secrets`         | List secret names in an environment (never values)                               |
| `relic history`         | List previous versions of a secret                                               |
| `relic rollback`        | Restore a previous version or a deleted secret                                   |
| `relic rotation`        | Check secret age and manage rotation policies                                    |
| `relic service-account` | Create, list, and revoke service accounts for CI/CD                              |
| `relic mcp`             | Start the MCP server for AI assistants                                           |
| `relic upgrade`         | Upgrade to the latest version                                                    |
| `relic version`         | Print the installed version                                                      |
| `relic telemetry`       | Manage anonymous usage data collection                                           |

### `relic run` options

| Flag                | Description                                                |
| ------------------- | ---------------------------------------------------------- |
| `-e, --environment` | Environment name (required)                                |
| `-f, --folder`      | Folder name                                                |
| `-s, --scope`       | `client`, `server`, or `shared`                            |
| `-p, --project`     | Project ID (overrides `RELIC_PROJECT_ID` and `relic.toml`) |
| `--inherit-env`     | Inherit parent variables except `RELIC_*` and `_RELIC_*`   |

By default the command receives your secrets and a [platform-specific set of system variables](https://docs.withrelic.com/development/runner#environment-allowlist). Secrets override inherited values. Options after the command name belong to the command; use `--` to separate them explicitly.

`relic shell` accepts the same options, plus `--force` to open a nested shell.

On macOS and Linux, `relic run` and `relic shell` use `exec` to replace the native CLI with the command. The command keeps the native CLI's PID, not the PID of the npm launcher. On Windows the native CLI waits for the child process. On every platform the command and its descendants can read the injected values.

### `relic push` options

| Flag                | Description                                           |
| ------------------- | ----------------------------------------------------- |
| `-e, --environment` | Environment name (required)                           |
| `-t, --target`      | `vercel`, `cloudflare`, `github`, or `fly` (required) |
| `-f, --folder`      | Folder name                                           |
| `-s, --scope`       | Comma separated: `client`, `server`, `shared`         |
| `--dry-run`         | Print the plan (names only) and exit                  |
| `--prune`           | Delete platform secrets that are not in Relic         |
| `-y, --yes`         | Skip confirmation (required in CI)                    |

See [Platform Sync](https://docs.withrelic.com/guides/platform-sync) for platform options and authentication.

### `relic check`

Catch missing keys before a deploy. Compares names from `.env.example` (and optionally your source code) with an environment, without decrypting anything, and exits `1` if a key is missing.

```bash
relic check -e production
relic check -e production --scan src --ignore NODE_ENV,PORT
relic check -e staging --compare production
```

See the [`relic check` guide](https://docs.withrelic.com/guides/check) for all options.

## CI/CD

Use a service account (recommended):

```bash
relic service-account create --name "ci-deploy" --github myorg/myrepo --branch main
```

For the GitHub Actions policy above, grant the job `id-token: write` so the CLI can request an OIDC token. The [`heycupola/relic`](https://github.com/heycupola/relic/blob/canary/action.yml) action can install Relic and run a command through `relic run` with a `relic.toml` profile:

```yaml
permissions:
  contents: read
  id-token: write

steps:
  - uses: actions/checkout@v4

  - uses: heycupola/relic@main
    with:
      service-token: ${{ secrets.RELIC_SERVICE_TOKEN }}
      oidc: true
      profile: app
      environment: production
      command: npm run deploy
```

Or install Relic yourself and run it in a later step:

```yaml
- name: Deploy with secrets
  env:
    RELIC_SERVICE_TOKEN: ${{ secrets.RELIC_SERVICE_TOKEN }}
  run: npx relic run -e production --profile app -- npm run deploy
```

| Variable              | Description                                                                             |
| --------------------- | --------------------------------------------------------------------------------------- |
| `RELIC_SERVICE_TOKEN` | Service account token (authentication and decryption)                                   |
| `RELIC_OIDC_TOKEN`    | OIDC token; requested automatically in GitHub Actions, set via `id_tokens` in GitLab CI |

`RELIC_API_KEY` + `RELIC_PASSWORD` still work but are deprecated because they put your master password in CI.

## Supported Platforms

| Platform | Architecture          |
| -------- | --------------------- |
| macOS    | ARM64 (Apple Silicon) |
| macOS    | x64 (Intel)           |
| Linux    | x64                   |
| Windows  | x64                   |

## Links

- [Website](https://withrelic.com)
- [Documentation](https://docs.withrelic.com)
- [GitHub](https://github.com/heycupola/relic)
