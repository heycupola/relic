# withrelic

[Relic](https://withrelic.com) is an end-to-end encrypted secrets manager. This plugin is one skill. It tells Claude to check which environment variables exist by name, and never to open a `.env` file or ask for a value.

The plugin contains no program, hook, or MCP server, and it sends nothing itself. The skill uses the Relic CLI, which you [install](https://docs.withrelic.com/introduction#installation) and sign in to yourself. When you ask Claude to set up Relic in a project, the skill has it register the CLI's local MCP server, `relic mcp --mode check`. That server answers which names are missing. It can't run commands or return values.

The CLI talks to Relic's service and decrypts values on your computer. It can send anonymous usage events and error reports, never secret names or values; `relic telemetry disable` turns this off. [What it collects](https://docs.withrelic.com/configuration/telemetry)

## The full plugin

The skill is an instruction, not a block: Claude can still open a `.env` file that is on disk. The guard that stops known reads of `.env` and key files, and the MCP server, come with the full plugin from our own marketplace. In Claude Code, run:

```text
/plugin marketplace add heycupola/relic
/plugin install relic@relic
```

The full plugin includes this skill, so remove `withrelic` after you install it. [Setup and limits](https://docs.withrelic.com/guides/coding-agents#install-the-claude-code-plugin)
