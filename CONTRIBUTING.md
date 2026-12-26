# Contributing to Relic

Thanks for your interest in contributing to Relic.

## Before you start

- Read the `LICENSE` and `CODE_OF_CONDUCT.md`.
- Open an issue before starting larger changes so implementation direction can be aligned early.
- Keep pull requests focused. Small, reviewable changes are much easier to merge than broad refactors.

## Repository structure

This is a Bun + Turborepo monorepo:

```text
apps/
  cli/          CLI and MCP server (TypeScript, Bun)
  web/          Website, dashboard, blog, changelog (Next.js + OpenNext)
  docs/         Documentation (Mintlify)
  og-worker/    Open Graph images (Cloudflare Workers)
  vscode-extension/  VS Code and Cursor integration
  browser-extension/ Chrome extension for Save and Fill (plain HTML/CSS/JS)
  raycast-extension/ Raycast commands for secrets and the vault (React)
  desktop/      macOS menu bar app (SwiftUI, Swift Package Manager)
  kubernetes/   External Secrets Operator provider and Helm chart (Go)
  terraform-provider/  Terraform provider (Go)

packages/
  backend/      Convex backend (database, mutations, queries)
  tui/          Terminal UI (React + OpenTUI on Bun)
  bulk-import/  Shared .env and JSON import parsers
  crypto/       Encryption primitives (AES-256-GCM, Argon2id)
  auth/         Authentication utilities
  runner/       Rust dynamic library for relic run and relic shell
  ui/           Shared React component library
  logger/       Logging utilities
  typescript-config/  Shared TS configs
```

`studio/` is a private submodule with marketing files. Clones skip it, and nothing in this repository depends on it.

## Local setup

1. Install [Bun](https://bun.sh) (see `packageManager` in `package.json`). Install [Rust and Cargo](https://rustup.rs/) for the native runner or the full workspace checks.
2. Install dependencies from the repository root:

```sh
bun install
```

3. Start the workspaces that define a `dev` script:

```sh
bun run dev
```

To work on a specific app or package, run commands from its directory:

```sh
cd apps/web && bun run dev
```

For `relic run` or `relic shell`, follow the [CLI development instructions](apps/cli/README.md#development). The [runner smoke test](packages/runner/README.md#development) checks process launch without an account or real secrets.

## Common commands

Run these from the repository root:

```sh
bun run lint          # Lint workspaces, including the Rust runner
bun run check-types   # Type-check TypeScript workspaces
bun run test          # Run workspace test scripts, including Cargo and Vitest
bun run format        # Format JS/TS workspaces and check Rust formatting
```

Use `bun run test` at the root to invoke Turborepo. `bun test` invokes Bun's own test runner directly.

## Content workflow

Blog posts live in `apps/web/content/blog` and changelog entries in `apps/web/content/changelog`.

GitHub Releases can be synced into changelog MDX with:

```sh
cd apps/web
bun run sync:changelog
```

Set `GITHUB_TOKEN` before running the sync script if the repository is private.

## Pull request expectations

- Explain the user-facing or developer-facing impact clearly.
- Include screenshots or recordings for visual changes.
- Add or update tests when behavior changes.
- Update docs or metadata when product behavior changes publicly.
- Avoid unrelated cleanup in the same pull request.

## Code style

- Follow the existing project structure and naming conventions.
- Prefer clear, explicit code over clever abstractions.
- Keep product-facing language consistent with the website and docs.
- Do not commit secrets, credentials, or environment-specific configuration.

## Reporting security issues

Do not open public issues for security vulnerabilities. Email `can@withrelic.com` directly.
