---
"@repo/cli": patch
"@repo/tui": patch
---

`relic member add` and the collaborators screen of the terminal UI find an account when its email was typed with capitals. The server stores emails in lowercase and compares them exactly, so `Sam@Example.com` found nobody. An email that finds nobody as it was typed is now looked up in lowercase too, and the review of `relic member add` shows the email of the account that was found.
