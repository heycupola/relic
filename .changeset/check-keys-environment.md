---
"@repo/cli": patch
---

`check-keys` says why it failed. When the project has no environment with the name that the MCP server was started with, such as `development`, the error names it and tells the user to create it or to start the server with `--environment`. The same goes for a missing folder. Before, every failure was "Could not check keys".
