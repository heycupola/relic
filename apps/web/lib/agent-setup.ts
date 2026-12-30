export const MCP_CLIENTS = ["Cursor", "Claude Code", "Codex", "OpenCode", "Copilot"] as const;
export type McpClient = (typeof MCP_CLIENTS)[number];

export const AGENT_MODES = [
  {
    id: "check",
    title: "Check keys",
    description: "Report missing names. No values or command execution.",
    prompt:
      "Use Relic’s check-keys for DATABASE_URL and REDIS_URL. Tell me which names are missing. Don’t open .env or run any commands.",
  },
  {
    id: "review",
    title: "Review runs",
    description: "You approve the command and keys. The agent gets the exit status without logs.",
    prompt:
      "Check DATABASE_URL and REDIS_URL with Relic. If both exist, request node verify.mjs through run-with-secrets with only those two keys. Report the exit status. Stop if declined or unavailable.",
  },
] as const;
/**
 * For someone who lets their agent do the setup. The steps are in skills/relic/SKILL.md, which the
 * site serves at /skill.md. It stays in English in every language, like the other prompts.
 */
export const AGENT_INSTALL_PROMPT = "Read withrelic.com/skill.md and set up Relic in this project.";

/** The plugin, and what an entry in relic.toml can add to a command. */
export const AGENT_MIN_VERSION = "0.20.1";
export const PLUGIN_INSTALL = `/plugin marketplace add heycupola/relic
/plugin install relic@relic`;
export const COMMAND_LIMITS = `[[agent.commands]]
command = ["bun", "test"]
environment = "development"
keys = ["DATABASE_URL"]
lease = "15m"
output = "redacted-tail"`;

type AgentMode = (typeof AGENT_MODES)[number]["id"];

/** Static, project-scoped instructions. The browser never needs a project ID or a credential. */
export function agentSetup(client: McpClient, mode: AgentMode) {
  const args = `["mcp", "--mode", "${mode}"]`;
  switch (client) {
    case "Claude Code":
      return {
        label: "Terminal",
        code: `claude mcp add --scope local relic -- relic mcp --mode ${mode}`,
        hint: "Run in your linked project. If Relic is already registered, edit its arguments instead.",
      };
    case "OpenCode":
      return {
        label: "Terminal",
        code: `opencode mcp add relic -- relic mcp --mode ${mode}`,
        hint: "Run in your linked project. Use project scope and restart OpenCode.",
      };
    case "Codex":
      return {
        label: ".codex/config.toml",
        code: `[mcp_servers.relic]\ncommand = "relic"\nargs = ${args}${mode === "review" ? "\ntool_timeout_sec = 300" : ""}`,
        hint: "Add this table to a trusted project’s configuration, then restart Codex.",
      };
    case "Cursor":
    case "Copilot": {
      const copilot = client === "Copilot";
      const tools = mode === "review" ? '["check-keys", "run-with-secrets"]' : '["check-keys"]';
      return {
        label: copilot ? ".mcp.json" : ".cursor/mcp.json",
        code: `{
  "mcpServers": {
    "relic": {
      "command": "relic",
      "args": ${args}${copilot ? `,\n      "type": "stdio",\n      "tools": ${tools}` : ""}
    }
  }
}`,
        hint: `Merge the relic entry into your project configuration, then restart ${client}.`,
      };
    }
  }
}
