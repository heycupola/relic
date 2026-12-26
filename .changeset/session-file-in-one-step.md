---
"@repo/cli": patch
"@repo/auth": patch
---

Fixed: commands that run at the same time, or a command beside the terminal UI, could answer "Not logged in" when one of them had just refreshed the session. The session file is now replaced in one step and read in one step, and it is written with mode `0600`.
