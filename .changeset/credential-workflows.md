---
"@repo/cli": minor
"relic-vscode": minor
---

Define application profiles in `relic.toml` and select them in the CLI, VS Code tasks and launch configurations. Use `relic where` to find declared references and `relic dev` to check a new checkout.

The new personal vault encrypts typed credentials independently of project keys. Opt into private development links with `--personal`. Request selected credentials for a limited time with `relic access`, run an expiring development preview with `relic env`, or review retained history with `relic timeline`. To review agent runs locally, start `relic mcp --approval ask`.

Publish a read-only copy of one environment with `relic env share`, review changes with `relic env refresh`, and revoke access separately from project membership. Check personal expiration dates with `relic vault health`, start confirmed PostgreSQL or SSH sessions with `relic connect`, and opt into local deployment history with `relic push --record-receipt`.

Existing project, environment and folder commands keep their defaults. Deploy the matching backend before distributing the new clients. The macOS menu bar app, save-only Chrome extension and optional macOS Chrome login filler are separate local builds.
