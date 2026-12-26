---
"@repo/cli": patch
---

With `--json`, a command that doesn't exist prints the error document too, for example `relic member invite --json`. A mistyped command is now named before an option it was given: `relic sercets --json` says `Unknown command "sercets"` instead of `Unknown option --json`. The `message` of a failed `relic secrets --json` no longer starts with `Error:`.
