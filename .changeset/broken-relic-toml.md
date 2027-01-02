---
"@repo/cli": patch
---

`relic mcp` refuses to run commands when the nearest `relic.toml` isn't valid TOML. Before, a syntax error turned the agent policy off, and only the approval prompt was left. This also stops runs in projects without a policy until the file is fixed.
