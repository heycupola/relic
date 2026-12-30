# Relic for Claude Code

The MCP server in check mode, the Relic skill, and a hook that stops known reads of `.env` and key files, and searches that would reach them. It needs Relic CLI 0.20.0 or later on your `PATH`.

```text
/plugin marketplace add heycupola/relic
/plugin install relic@relic
```

[Setup and limits](https://docs.withrelic.com/guides/coding-agents#install-the-claude-code-plugin)

`skills/relic/SKILL.md` is a copy of [`skills/relic/SKILL.md`](../../skills/relic/SKILL.md) in this repository. Change both together; a test in `apps/cli` compares them.
