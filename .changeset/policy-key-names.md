---
"@repo/cli": patch
---

The approval prompt for a command in `[[agent.commands]]` now names only the keys that the entry gives. Before, it listed every key of the environment, although the command got only the chosen ones.
