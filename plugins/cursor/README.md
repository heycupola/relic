# Relic for Cursor

[Relic](https://withrelic.com) is an end-to-end encrypted secrets manager. This plugin adds the Relic skill, which tells Cursor's agent to check which environment variables exist by name, and never to open a `.env` file or ask for a value.

The plugin contains no program, hook, or MCP server. When you ask the agent to set up Relic in a project, the skill has it:

1. Install the Relic CLI, if it is missing.
2. Add `relic mcp --mode check` to the project's `.cursor/mcp.json`. The server answers which names are missing. It can't run commands or return values.

You run `relic login` and `relic init` yourself, in your own terminal. The CLI signs in to Relic's service and decrypts values on your computer. It can send anonymous usage events, never secret names or values; `relic telemetry disable` turns this off. [What it collects](https://docs.withrelic.com/configuration/telemetry)

The skill is an instruction, not a block: it doesn't stop the agent from opening a `.env` file that is still on disk. [Setup and limits](https://docs.withrelic.com/guides/coding-agents)

`skills/relic/SKILL.md` is a copy of [`skills/relic/SKILL.md`](../../skills/relic/SKILL.md) in this repository. Change them together; a test in `apps/cli` compares them.
