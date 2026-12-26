---
"@repo/cli": minor
---

`relic vault link`, `relic member add`, `relic access unprotect` and `relic access override` ask a person first, as `relic vault reveal` and `relic access approve` do. At a terminal each one shows what is about to happen and waits for your answer: a yes for a vault link, the email for a new collaborator, the environment's name for the other two. Each needs an interactive terminal and refuses to run in CI. A script that ran one of them with `--json` now gets the error `approval_required`, and nothing is changed. Relic Desktop confirms them with `--review --json` and `--desktop --stdin --json`.

`relic access unprotect` tells you before the question when your role can't change the protection, and `relic access override` when the environment or the folder doesn't exist or the environment isn't protected. An override is recorded for the environment and the folder that were shown: it fails with `review_changed` when a name points somewhere else by then. The question of `relic vault link` names the project, and `relic member add` shows the access that every member of an organization has in the project. `relic member add` refuses your own email before it asks.
