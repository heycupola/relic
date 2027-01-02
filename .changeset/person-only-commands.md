---
"@repo/cli": minor
"@repo/tui": minor
"@repo/auth": minor
---

Making a recovery code, resetting the master password without a code, and approving a device now ask for the login password of your computer on macOS and Linux, in the CLI and the terminal app. `relic agent guard` refuses these commands, `relic recovery remove`, `relic password change`, `relic unlock --device` and the terminal app itself when a coding agent tries to run them, also inside `script`, `expect`, `tmux`, `screen` or `sh -c`.
