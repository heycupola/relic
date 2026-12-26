---
"@repo/cli": minor
"@repo/auth": patch
---

Scripts and apps can do more with the CLI's JSON output. `relic whoami`, `relic logout`, `relic import`, `relic rollback`, `relic rotation set` and `relic rotation clear` now accept `--json`. `relic import --json` needs `--dry-run` or `--yes`, and `relic rollback --json` needs `--yes`.

The new `relic password unlock` command checks your master password and stores it on this device, from a hidden prompt or stdin.

`relic projects --json` also shows what you can manage, organization access, protected environments, rotation policies and what could not be loaded. `relic secrets --json --details` adds IDs, value types, dates, the last editor and rotation policies. `relic history --reveal --version <n>` decrypts only one version.

`--json` errors have four new codes: `password_required`, `password_incorrect`, `no_keys` and `network`. `relic history --json`, `relic rotation status --json` and commands called with a missing or unknown option now print their errors as JSON too. `relic history --json --reveal` now always needs `--yes`.

Fixed: when the server can't be reached, commands and the terminal UI say "Couldn't reach Relic" instead of "Not logged in". Refreshing the session times out after 30 seconds, and `relic projects` fails instead of listing projects without their environments.
