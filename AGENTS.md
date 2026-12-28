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

## Interface

These rules hold for every surface: web, emails, TUI, Chrome extension and Mac app.

1. No colored bar on the left edge of a box, row, or quote. Use a background or a full border.
2. Delete text that repeats its title, label, or button. Say once per flow what is encrypted and where.
3. Never open a dialog from a dialog.
4. Write plain copy: "Overview", not "Good morning, Sam". No greetings, thanks, or slogans.
5. When a screen is done, look at it again and delete more. Do not add tiles for numbers the page already shows.
6. Badges are for exceptions, such as "shared", "locked", or "expired". The normal state gets none. The plan beside the account name is the one standing badge.
7. Nothing moves after it shows. Reserve the space of late content, and put action results over the page.
8. When a row opens something, the whole row is the link. Other controls in it stay above the link.
9. Before you design a screen, look at how good apps solve the same one.
10. A page loads with one skeleton, shaped like its content, until all of its data is there.
11. Text and icons stand in shared columns. A tab, search box or button starts on the same line as the rows under it, and the line under a page title continues the line under the logo.
12. Take spacing from what is there: one height for page titles, one for card titles, one for tab strips (`PageHeader`, `DashboardCard`, `tabStrip`). No one-off gaps.
13. Color means state: violet for the current item, amber for a warning, red for danger. Ordinary icons are gray.
14. An icon says something its text doesn't, or helps to find the row. Do not put the same icon on every row, in a box or not.
15. Mono is for what people type or paste: secret names, commands, IDs, tokens. Times, counts, emails and labels use the normal font.
16. Show an ID only where people copy it, not in lists.

Web text lives in `apps/web/lib/i18n` in every locale. When you delete text, delete its key from all of them.

## Testing

- CLI: `cd apps/cli && bun test`. If guard tests fail because a global `core.hooksPath` is set, run with `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1`.
- Backend: `cd packages/backend && bun run test` runs Vitest. Use `bun run test`, not `bun test`. The full suite is slow and memory-heavy, so run the files you touched with `bunx vitest run test/<file> --maxWorkers=1`.
- Desktop: `swift build` and `swift test` in `apps/desktop` need macOS.
- Chrome extension: `bun test fill.test.js` and `sh scripts/build-zip.sh` in `apps/browser-extension`.
- Docs: `cd apps/docs && bunx mint validate`.

## Verify locally before you push

This repository is public, so GitHub's standard runners are free here. The time
is still shared, and a red run that a local check would have caught helps nobody.

- Before every push, run `bun run verify`, and the tests
  of what you touched (see "Testing"). For `packages/runner`, also run
  `cargo clippy --all-targets -- -D warnings` and `cargo test` there. CI is the last check, not the first one.
- Never skip the hooks (`--no-verify`, `LEFTHOOK=0`). If a check cannot run on
  your machine, say in the pull request which one and why.
- Collect changes and push once. Do not push to see whether CI passes.
- When a run fails, read its log and reproduce the failure locally before you
  push again. Do not just start it again.
- Do not add temporary workflows, or workflows that run on every push to a work
  branch. Ask the owner before you add a job on macOS or Windows, or start a run
  that takes more than about 10 minutes, and say what it costs.
