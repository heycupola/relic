---
"@repo/cli": minor
"relic-vscode": minor
"@repo/tui": patch
---

Start `relic mcp --mode check` in a linked project to let a coding agent check requested key names without running code. Choose `--mode review` to approve a command and its exact keys locally. Reviewed runs return exit status without stdout or stderr. Existing `relic mcp` registrations keep their tool set and approval settings.

In VS Code or Cursor, use **Relic: Copy Key Check for Agent** on a static environment reference to copy a names-only task. The terminal sign-in screen now uses the same tagline as the website.
