import { basename } from "node:path";
import type { Command } from "commander";
import { secretFileInToolCall } from "../lib/agent-files";

/** What a PreToolUse hook prints to refuse a call. Printing nothing lets the call go on. */
export interface HookDenial {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "deny";
    permissionDecisionReason: string;
  };
}

/** Decides about one PreToolUse event. Throws when the event is not in the format it knows. */
export async function guardToolCall(raw: string): Promise<HookDenial | null> {
  const event: unknown = JSON.parse(raw);
  if (typeof event !== "object" || event === null) throw new Error("Expected a JSON object");
  const { tool_name: tool, tool_input: input, cwd } = event as Record<string, unknown>;
  if (typeof tool !== "string" || typeof input !== "object" || input === null) {
    throw new Error("Expected tool_name and tool_input");
  }
  const file = await secretFileInToolCall({
    tool,
    input: input as Record<string, unknown>,
    cwd: typeof cwd === "string" ? cwd : process.cwd(),
  });
  if (!file) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `Relic stopped this call because ${JSON.stringify(basename(file))} can hold secrets in plain text. ` +
        "Do not read it another way. Use Relic's check-keys to check which names exist, " +
        "or ask the user to run the command in their own terminal.",
    },
  };
}

export function registerAgentCommands(program: Command): void {
  const agent = program.command("agent").description("Control what coding agents can reach");

  agent
    .command("guard")
    .description("Claude Code hook: refuse a tool call that reads a .env or key file")
    .addHelpText(
      "after",
      `
Reads one PreToolUse event as JSON from stdin. The Relic plugin for Claude Code
runs it for you: https://docs.withrelic.com/guides/coding-agents

It stops the reads it knows. A script can still open the file, so delete the
file once its values are in Relic.`,
    )
    .action(async () => {
      try {
        const denial = await guardToolCall(await Bun.stdin.text());
        if (denial) console.log(JSON.stringify(denial));
      } catch {
        // Claude Code shows this and lets the call go on. The event itself can hold a secret.
        console.error("Relic could not read this hook event, so the call was not checked.");
        process.exitCode = 1;
      }
    });
}
