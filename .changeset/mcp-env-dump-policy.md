---
"@repo/cli": patch
---

Remove the model-settable `allowDangerousEnvDump` argument from the MCP `run-with-secrets` tool and gate environment-dump opt-in on `RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP=true` on the MCP server process (unavailable in review mode). Block high-signal interpreter environment-dump one-liners (`node`, `bun`, `deno`, `python`, `ruby`, `perl`, `php`) by default.
