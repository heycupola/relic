<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/relic-logo-light.svg">
    <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/relic-logo-dark.svg">
    <img alt="relic" src="./apps/web/public/relic-logo-dark.svg" width="48">
  </picture>
</p>

<p align="center">
  End-to-end encrypted secrets for developers and AI agents.<br>
  Manage, share, and inject environment variables. Relic encrypts values on your device and redacts command output for AI agents on a best-effort basis.
</p>

<p align="center">
  <a href="https://github.com/heycupola/relic/stargazers"><img src="https://img.shields.io/github/stars/heycupola/relic?style=flat" alt="GitHub Stars"></a>
  <a href="https://github.com/heycupola/relic/blob/canary/LICENSE"><img src="https://img.shields.io/github/license/heycupola/relic" alt="License"></a>
  <a href="https://docs.withrelic.com"><img src="https://img.shields.io/badge/docs-withrelic.com-blue" alt="Docs"></a>
</p>

<p align="center">
  <a href="https://withrelic.com"><img src="./apps/docs/assets/tui-overview.png" alt="Relic Terminal UI" width="800"></a>
</p>

---

### What is Relic?

Relic is a CLI-first, end-to-end encrypted secret manager built for developers, teams, and AI coding workflows.

- **Encrypted on your device:** Relic encrypts secret values with AES-256-GCM before upload. Secret names stay visible so you can search and organize them.
- **Run without a plaintext `.env` file:** Paste `.env` content into the TUI or import from Doppler, Infisical, Vercel, and 1Password. Use `relic run` for one command or `relic shell` for an interactive session.
- **MCP server (`relic mcp`):** Let Cursor, Claude Code, Codex, and Zed list secret names and run trusted commands. Relic blocks common environment dumps by default and redacts matching values from captured output on a best-effort basis.
- **Direct platform sync (`relic push`):** Decrypt locally and sync straight to Vercel, Cloudflare Workers, GitHub Actions, Fly.io, and more with diff plans (`+`, `~`, `-`).
- **Shift-left protection (`relic guard` & `relic check`):** Block accidental `.env` or secret leaks in pre-commit hooks, and validate missing keys in your IDE or CI.
- **Encrypted team sharing & OIDC CI/CD:** Share projects using per-collaborator public keys, and run pipelines with passwordless OIDC service accounts.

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
relic                                          # Create or open a project and its environments
relic init                                     # Link your project (creates relic.toml)
relic import -e development                    # Import the local .env file
relic shell -e development                     # Open a shell; type exit to leave
relic run -e production -- npm run deploy      # Run any command with secrets injected
relic push -e production --target vercel       # Sync directly to Vercel, Cloudflare, GitHub, or Fly
```

### Use with AI Agents (MCP)

Add Relic to Cursor, Claude Code, Codex, or Zed so your AI assistant can run tests and scripts without reading a `.env` file:

```bash
claude mcp add relic -- relic mcp
```

### How It Works

Each project has its own encryption key. Relic wraps that key for each collaborator using RSA-OAEP. A key derived from your master password with Argon2id protects your private key.

`relic run` and `relic shell` decrypt values locally. The [Rust runner](https://docs.withrelic.com/development/runner) passes them as environment variables without creating a plaintext `.env` file.

On macOS and Linux, the `canary` runner uses `exec` to replace the native CLI with your command. The command keeps the CLI's PID and receives signals directly. No separate CLI process keeps a copy of the decrypted values while it runs. On Windows, the CLI starts a child process and waits for it.

Your command and its child processes can read the injected values. Only run code you trust.

Learn more in the [documentation](https://docs.withrelic.com).

### Contributing

If you're interested in contributing to Relic, please read our [contributing guide](./CONTRIBUTING.md) before submitting a pull request.

For security issues, email [can@withrelic.com](mailto:can@withrelic.com) directly. Do not open public issues.

---

[Website](https://withrelic.com) | [Documentation](https://docs.withrelic.com) | [Changelog](https://withrelic.com/changelog) | [Discord](https://discord.gg/2vNRzRMY6K) | [X](https://x.com/icanvardar)
