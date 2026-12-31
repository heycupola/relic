<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/relic-logo-light.svg">
    <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/relic-logo-dark.svg">
    <img alt="relic" src="./apps/web/public/relic-logo-dark.svg" width="48">
  </picture>
</p>

<p align="center">
  <strong>Secrets for your code, not your prompts.</strong><br>
  An open-source, end-to-end encrypted secret manager for developers, teams, and coding agents.
</p>

<p align="center">
  <a href="https://github.com/heycupola/relic/stargazers"><img src="https://img.shields.io/github/stars/heycupola/relic?style=flat" alt="GitHub Stars"></a>
  <a href="https://github.com/heycupola/relic/blob/canary/LICENSE"><img src="https://img.shields.io/github/license/heycupola/relic" alt="License"></a>
  <a href="https://docs.withrelic.com"><img src="https://img.shields.io/badge/docs-withrelic.com-blue" alt="Docs"></a>
  <a href="https://glama.ai/mcp/servers/heycupola/relic"><img src="https://glama.ai/mcp/servers/heycupola/relic/badges/score.svg" alt="Relic MCP server on Glama"></a>
</p>

<p align="center">
  <a href="https://withrelic.com"><img src="./apps/docs/assets/tui-project-view.png" alt="A project in the Relic terminal UI" width="800"></a>
</p>

<p align="center">
  <a href="https://docs.withrelic.com/guides/desktop-app"><img src="./apps/docs/assets/desktop-window-dark.png" alt="A project in the Relic Mac app" width="800"></a>
</p>

<p align="center">
  <a href="https://docs.withrelic.com/guides/web-vault"><img src="./apps/docs/assets/web-vault-dark.png" alt="A project in the web vault" width="396"></a>
  <a href="https://docs.withrelic.com/guides/raycast"><img src="./apps/docs/assets/raycast-search-secrets.webp" alt="Relic in Raycast" width="396"></a>
</p>

---

### What is Relic?

Your tests need `DATABASE_URL`. A coding agent investigating a failure might only need to know whether it’s missing. Relic lets you make that distinction.

- **Encrypted on your device:** Relic encrypts secret values with AES-256-GCM before upload. Secret names stay visible so you can search and organize them.
- **Run without a plaintext `.env` file:** Paste `.env` content into the TUI or import from Doppler, Infisical, Vercel, and 1Password. Use `relic run` for one command or `relic shell` for an interactive session.
- **Built-in MCP server:** [Check names or review a run](#work-with-a-coding-agent) from a local project.
- **Direct platform sync (`relic push`):** Decrypt locally and sync straight to Vercel, Cloudflare Workers, GitHub Actions, Fly.io, and more with a plan of every change first.
- **Shift-left protection (`relic guard`, `relic scan` & `relic check`):** Block accidental `.env` or secret leaks in pre-commit hooks, scan CI logs and GitHub for leaked values, and validate missing keys in your IDE or CI.
- **Encrypted team sharing & OIDC CI/CD:** Share projects using per-collaborator public keys, keep them in an organization with viewer and editor roles, and run pipelines with passwordless OIDC service accounts.
- **Protected environments, SSO & SCIM:** Require a second member's approval or a recorded break-glass reason before anyone reads production, and provision teams from Okta or Microsoft Entra ID.
- **Credential lifecycle:** Reference one secret from another (`${{ shared.DATABASE_URL }}`), rotate Stripe, AWS, and PostgreSQL credentials with `relic rotate`, and lease short-lived PostgreSQL roles with `relic run --db-lease`.
- **Scriptable end to end:** Project, environment, folder, member, password, and secret operations all have CLI commands with `--json` output for scripts and agents.
- **Everywhere you work:** A web vault for teammates without a terminal, a Chrome extension, a macOS app with Touch ID approvals for agents, a VS Code and Cursor extension, a Raycast extension, a Kubernetes provider, and a Terraform provider.

### Install — try Relic in ~60 seconds

macOS / Linux:

```bash
curl -fsSL https://withrelic.com/install | bash
relic login
relic          # Create a project, a development environment, and a test secret
relic init     # Link this directory to the project
relic run -e development -- echo ok
```

Windows (PowerShell):

```powershell
irm https://withrelic.com/install.ps1 | iex
relic login
relic          # Create a project, a development environment, and a test secret
relic init
relic run -e development -- cmd /c echo ok
```

Alternates: `brew install heycupola/tap/relic` · `npm install -g relic` · `bun add -g relic`

Prebuilt binaries are also available on the [releases page](https://github.com/heycupola/relic/releases).

### Quick Start

```bash
relic login                                    # Authenticate via browser
relic unlock                                   # On a new device: password, another device, or recovery code
relic                                          # Create or open a project and its environments
relic recovery create                          # Print a recovery code to keep outside Relic
relic init                                     # Link your project (creates relic.toml)
relic import -e development                    # Import the local .env file
relic shell -e development                     # Open a shell; type exit to leave
relic run -e production -- npm run deploy      # Run any command with secrets injected
relic push -e production --target vercel       # Sync directly to Vercel, Cloudflare, GitHub, or Fly
```

### Work with a coding agent

After `relic login` and `relic init`, connect an MCP client in your project. Start with **check** mode. For example, in Claude Code:

```bash
claude mcp add --scope local relic -- relic mcp --mode check
```

> Use Relic to check whether DATABASE_URL and REDIS_URL are present. Tell me only what's missing.

The only tool is `check-keys`. It checks names in `development` by default. If the agent also needs to run tests, change the server arguments to `mcp --mode review`. You approve each command and its exact key list locally. The command receives those values; the agent gets the exit status without logs.

Check `relic mcp --help` for `--mode` first. Omitting it enables the original, broader tool set, which asks you before each run and returns output with best-effort redaction. An approved program can still read its environment. Review the code it runs.

Using [Wrapper](https://wrapper.sh) to follow your agent from a phone? Share the agent’s terminal in check mode. Keep sign-in and secret editing in a private terminal.

In Claude Code, the plugin adds the same server, the skill, and a hook that stops known reads of `.env` and key files. It needs Relic CLI 0.20.0 or later:

```text
/plugin marketplace add heycupola/relic
/plugin install relic@relic
```

Still have a `.env` file on disk? `relic scan --agents` lists the files an agent could open. [Block it in Claude Code, Codex, Cursor, and Copilot](https://withrelic.com/blog/stop-coding-agents-reading-env-files).

[Client setup](https://withrelic.com/agents) · [Example project](./examples/agent-handoff) · [Agent skill](./skills/relic/SKILL.md) · [MCP reference](https://docs.withrelic.com/development/mcp)

### How It Works

Each project has its own encryption key. Relic wraps that key for each collaborator using RSA-OAEP. A key derived from your master password with Argon2id protects your private key. A recovery code, a passkey, or another of your devices can open it too, so a forgotten password isn't the end. If you lose all of them, nobody can recover your secrets. See [Account recovery](https://docs.withrelic.com/guides/account-recovery).

`relic run` and `relic shell` decrypt values locally. The [Rust runner](https://docs.withrelic.com/development/runner) passes them as environment variables without creating a plaintext `.env` file.

On macOS and Linux, the runner uses `exec` to replace the native CLI with your command. The command keeps the CLI's PID and receives signals directly. No separate CLI process keeps a copy of the decrypted values while it runs. On Windows, the CLI starts a child process and waits for it.

Your command and its child processes can read the injected values. Only run code you trust.

Learn more in the [documentation](https://docs.withrelic.com). For the encryption design, its limits, and how to report a vulnerability, see the [security whitepaper](https://docs.withrelic.com/security/whitepaper), [threat model](https://docs.withrelic.com/security/threat-model), and [SECURITY.md](./SECURITY.md).

### Compare

[Relic, Doppler, Infisical, 1Password, and dotenvx](https://withrelic.com/blog/relic-vs-doppler-infisical-1password-dotenvx) differ on who can decrypt your values, self-hosting, and price. The comparison includes when not to use Relic. Coming from Doppler? Follow the [migration guide](https://docs.withrelic.com/guides/migrate-from-doppler).

### Contributing

If you're interested in contributing to Relic, please read our [contributing guide](./CONTRIBUTING.md) before submitting a pull request.

For security issues, email [can@withrelic.com](mailto:can@withrelic.com) directly. Do not open public issues.

---

[Website](https://withrelic.com) | [Documentation](https://docs.withrelic.com) | [Changelog](https://withrelic.com/changelog) | [Discord](https://discord.gg/2vNRzRMY6K) | [X](https://x.com/icanvardar)
