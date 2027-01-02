# Relic for Claude Code

[Relic](https://withrelic.com) is an end-to-end encrypted secrets manager. This plugin lets Claude check which environment variables exist by name, and stops its known ways to read `.env` and key files. It needs [Relic CLI](https://docs.withrelic.com/introduction#installation) 0.20.1 or later on your `PATH`.

```text
/plugin marketplace add heycupola/relic
/plugin install relic@relic
```

## What it runs

- **MCP server:** `relic mcp --mode check`. It has one tool, `check-keys`, which takes names and returns the missing ones. It can't run commands or return values. It asks Relic's service for the names in the project that you linked with `relic init`, with the login from `relic login`.
- **Hook:** `relic agent guard`, before Claude uses Read, Edit, Grep, Bash, or PowerShell. It gets the tool call from Claude Code, checks it on your computer, and refuses it when it would read a `.env` or key file, or run a Relic command that needs you or hands out values, such as `relic recovery create`, `relic run` and `relic export`. It doesn't send the call to Relic.
- **Skill:** how to set up Relic and work with names instead of values.

The CLI can send anonymous usage events and error reports, never secret names, values, or project details. Turn this off with `relic telemetry disable`. [What it collects](https://docs.withrelic.com/configuration/telemetry)

The hook stops known reads. It isn't a sandbox: a script can still open the file. [Setup and limits](https://docs.withrelic.com/guides/coding-agents#install-the-claude-code-plugin)

`skills/relic/SKILL.md` is a copy of [`skills/relic/SKILL.md`](../../skills/relic/SKILL.md) in this repository. Change them together; a test in `apps/cli` compares them.
