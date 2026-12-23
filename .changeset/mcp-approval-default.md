---
"@repo/cli": minor
---

`relic mcp` now asks for local approval before each `run-with-secrets` call when `--approval` isn't set. Previously, it ran commands without asking. If no prompt is available, such as on Windows, in containers, or in CI with a service token, the run is refused; pass `--approval off` to keep the old behavior. `--mode check`, `--mode review`, and explicit `--approval` settings don't change.
