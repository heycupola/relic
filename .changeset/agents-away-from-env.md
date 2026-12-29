---
"@repo/cli": minor
---

`relic scan --agents` lists the `.env` and key files a coding agent could open from the current directory, without printing values or variable names. A new Claude Code plugin adds the MCP server in check mode, the Relic skill, and a hook (`relic agent guard`) that stops known reads of those files.
