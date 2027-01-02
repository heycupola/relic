---
"@repo/cli": minor
"@repo/backend": minor
---

`relic agent suggest` compares `[[agent.commands]]` with what coding agents asked for in the last 30 days and proposes a smaller policy as a diff. It changes nothing by itself. `relic policy check` finds out whether a change to `relic.toml` lets agents do more, with exit codes for CI. In GitHub Actions, `policy-check` shows the findings in the pull request, and `policy-reviewers` requires an approval.
