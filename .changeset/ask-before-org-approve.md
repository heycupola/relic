---
"@repo/cli": minor
---

`relic org approve` asks a person before it gives out project keys. At a terminal it shows each project with the people who would get its key, and goes on only after you type the person's email, or the number of people when there is more than one. It needs an interactive terminal and refuses to run in CI. `--yes` no longer skips the question. A script that ran it with `--json`, with or without `--yes`, now gets the error `approval_required`, and one that runs it with `--yes` and no terminal is refused too. Nothing is changed in either case. The command also takes `--review --json` and `--desktop --stdin --json`, so that Relic Desktop can confirm it once the app supports this request.

An account without encryption keys is refused before the question.
