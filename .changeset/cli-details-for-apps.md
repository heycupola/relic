---
"@repo/cli": minor
---

`--json` errors have five new codes: `rate_limited`, `plan_required`, `permission_denied`, `project_inaccessible` and `grant_required`. These cases had the code `failed` before, so a script that matches `failed` for them needs the new code. Errors can also carry `retryAfterSeconds` and `upgradeUrl`, and a paid action without `--yes` carries `confirmation` and `confirmationMessage`. Commands that run with `RELIC_API_KEY` or `RELIC_SERVICE_TOKEN` name the same cases.

`relic secrets get --audit` and `relic history --reveal --audit` record the read in the project's activity log.

The new `relic secrets scope` command changes a secret's scope without sending its value again.

`relic secrets --json --details` shows the email of the last editor as `updatedByEmail`.

Fixed: `relic secrets -e <env>` shows the server's sentence when the server refuses the listing, not the error's raw data. Vault commands show the server's own sentence for too many requests, a missing role, or a plan limit.
