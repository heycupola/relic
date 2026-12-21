<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# Relic

Relic is an end-to-end encrypted secrets manager. `CONTRIBUTING.md` lists the workspaces and the root commands.

## Rules

- Secret values, project keys, and private keys never leave the device unencrypted. Encrypt and decrypt in the client with `packages/crypto` (or a byte-compatible port with a test vector generated from it, as in `apps/terraform-provider` and `apps/kubernetes`). Never put plaintext in arguments, logs, errors, telemetry, browser storage, or the backend.
- Every TUI action needs a scriptable CLI command with `--json` output. Put shared logic in a package, such as the rotation payload builders in `packages/crypto/rotation.ts`, so the CLI and TUI use the same code.
- Backend changes must be additive: old CLI versions keep working against the new backend.
- Pushing to `main` deploys the Convex backend and the website (`deploy-backend.yml`, `deploy-web.yml`). Land work on `canary` first.
- User-facing behavior changes need docs in `apps/docs` (and a `docs.json` nav entry for a new page) plus a changeset in `.changeset`.

## Testing

- CLI: `cd apps/cli && bun test`. If guard tests fail because a global `core.hooksPath` is set, run with `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`.
- Backend: `cd packages/backend && bun run test` runs Vitest. Use `bun run test`, not `bun test`. The full suite is slow and memory-heavy, so run the files you touched with `bunx vitest run test/<file> --maxWorkers=1`.
- Desktop: `swift build` and `swift test` in `apps/desktop` need macOS.
- Chrome extension: `bun test fill.test.js` and `sh scripts/build-zip.sh` in `apps/browser-extension`.
- Docs: `cd apps/docs && bunx mint validate`.
