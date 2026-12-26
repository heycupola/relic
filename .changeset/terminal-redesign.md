---
"@repo/cli": minor
"@repo/tui": minor
---

The terminal UI has a new design that uses the whole terminal. A project shows its environments in a sidebar with a preview of what is in each one, `/` filters any list, and `ctrl+p` opens a searchable list of every command. It comes with eight themes, each with a dark and a light look. Pick one with "Switch theme" in that list or with the new `relic theme` command. Revoking a collaborator and rotating the key is now confirmed with `y` instead of `enter`.

The CLI prints all its output in one style: a small colored mark in front of each result, details under it, and plain tables without borders. Every command has the same help screen. `--json` output and exit codes stay the same.

The terminal UI and the tables of the CLI draw a control character in a name or a value as `?`, so the data of a project can't send commands to your terminal. Names in CLI messages are in double quotes.
