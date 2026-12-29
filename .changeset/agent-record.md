---
"@repo/cli": minor
"@repo/tui": minor
"@repo/backend": minor
---

Relic now records what coding agents ask to run: the key names, the policy entry, the answer and the result, never the command or a value. `relic agent log` lists the runs, `m` opens them in the terminal app, and the dashboard shows them under Activity. The refusal of a command outside the agent policy no longer repeats the command.
