---
"@repo/cli": patch
---

`relic agent guard`, the hook of the Claude Code plugin, let some reads of a secret file through. Update if you use the plugin.

- It now refuses a search of a folder that would reach a `.env` or key file: `grep -r`, `rg`, `ag`, `git grep`, `find -exec`, `find | xargs`, and the Grep tool. The refusal names the options that leave those files out, and a search that can't reach one goes on.
- It now checks the path that the shell makes of `$HOME`, `$PWD` and other variables, `cd` earlier in the line, globs and loops. Before, `cat $HOME/.aws/credentials`, `cd config && cat server.pem` and `cat config/*` went through.

`relic mcp --mode check` starts in a folder without `relic.toml`. `check-keys` then answers with the next step: `relic scan --agents`, then `relic init`. Before, a new install of the plugin showed a failed server.
