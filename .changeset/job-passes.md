---
"@repo/cli": minor
"@repo/backend": minor
---

A job pass lets a coding agent run a few commands several times after one approval. The agent asks for it with `request-pass`, and the approval window shows every command, key and limit. A pass can only be narrower than `[[agent.commands]]` in `relic.toml`, and nothing extends it. It ends by time, by number of runs, when the computer sleeps, or with `relic agent end`, and then its commands are stopped and their database leases end. `relic agent passes` lists the active ones, and the terminal app shows them under `m`, then `p`.
