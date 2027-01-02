# Changelog

## 0.5.0

### Minor Changes

- 23ec278: **Relic: Suggest a Smaller Agent Policy** shows as a diff what the agent policy in `relic.toml` allows and no agent asked for in the last 30 days. It changes the file only when you choose to. It needs Relic CLI 0.21.0 or later.

## 0.4.1

### Patch Changes

- 969293f: **Allow a Command for Agents** now writes a secret in a folder as `folder/KEY`. Before, the entry named the key alone, and the agent's run failed.

## 0.4.0

### Minor Changes

- 4d7a931: **Relic: Allow a Command for Agents** adds an `[[agent.commands]]` entry to `relic.toml` for a command, an environment and keys you pick. **Relic: Show Agent Runs** lists what agents asked to run in the project.

## 0.3.2

### Patch Changes

- 70c5281: Update dependencies with known security issues.

## 0.3.1

### Patch Changes

- cc3f300: Show the new Relic logo as the extension icon.

## 0.3.0

### Minor Changes

- 83f3882: Start `relic mcp --mode check` in a linked project to let a coding agent check requested key names without running code. Choose `--mode review` to approve a command and its exact keys locally. Reviewed runs return exit status without stdout or stderr. Existing `relic mcp` registrations keep their tool set and approval settings.

  In VS Code or Cursor, use **Relic: Copy Key Check for Agent** on a static environment reference to copy a names-only task. The terminal sign-in screen now uses the same tagline as the website.

### Patch Changes

- ff29c6d: Prepare the extension for the VS Code Marketplace and Open VSX, and sign each package with an SBOM and build provenance.

## 0.2.0

### Minor Changes

- 5e0e203: Define application profiles in `relic.toml` and select them in the CLI, VS Code tasks and launch configurations. Use `relic where` to find declared references and `relic dev` to check a new checkout.

  The new personal vault encrypts typed credentials independently of project keys. Opt into private development links with `--personal`. Request selected credentials for a limited time with `relic access`, run an expiring development preview with `relic env`, or review retained history with `relic timeline`. To review agent runs locally, start `relic mcp --approval ask`.

  Publish a read-only copy of one environment with `relic env share`, review changes with `relic env refresh`, and revoke access separately from project membership. Check personal expiration dates with `relic vault health`, start confirmed PostgreSQL or SSH sessions with `relic connect`, and opt into local deployment history with `relic push --record-receipt`.

  Existing project, environment and folder commands keep their defaults. Deploy the matching backend before distributing the new clients. The macOS menu bar app, save-only Chrome extension and optional macOS Chrome login filler are separate local builds.

## 0.1.2

- Refresh extension description, README, and Marketplace keywords for end-to-end encrypted secrets and AI coding workflows.

## 0.1.1

- Release the extension for installation from the VS Code Marketplace and Open VSX.

## 0.1.0

- Status bar environment picker backed by `relic projects --json`.
- **Relic: Run with Secrets**, a `relic` task type, and `package.json` scripts as tasks.
- **Relic Shell** terminal profile with a fallback for CLIs without `relic shell`.
- Debug Node.js, Bun, and Python with secrets via `"relic": true` or **Relic: Debug Current File with Secrets**.
- Missing-secret diagnostics for JavaScript, TypeScript, and Python, using names from `relic secrets --json`.
- Setup guidance when the CLI is missing, outdated, or logged out.
