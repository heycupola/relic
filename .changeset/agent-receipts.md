---
"@repo/cli": minor
---

Each job pass now has two signed receipts, one for the approval and one for the end. They hold the policy entries, the key names, the limits and the result of each run, and never a command or a value. `relic agent receipts` lists them, and with `--json` it exports them. `relic agent verify` checks the signatures and the order without a network.
