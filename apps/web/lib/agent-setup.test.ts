import { describe, expect, test } from "bun:test";
import { AGENT_MODES, agentSetup, MCP_CLIENTS } from "./agent-setup";
import { AGENT_SKILL_PATH, AGENTS_PATH, getAbsoluteUrl, PUBLIC_SITE_ROUTES } from "./site";
import { INDEX_MARKDOWN, LLMS_TXT } from "./site-markdown";

describe("Coding agent setup", () => {
  for (const { id } of AGENT_MODES) {
    test(`${id} configurations start a local server with the selected policy`, () => {
      const args = ["mcp", "--mode", id];
      for (const client of MCP_CLIENTS) {
        const { code, label } = agentSetup(client, id);
        if (label === "Terminal") {
          expect(code).toEndWith(` -- relic ${args.join(" ")}`);
        } else if (label.endsWith(".toml")) {
          expect(Bun.TOML.parse(code)).toMatchObject({
            mcp_servers: { relic: { command: "relic", args } },
          });
        } else {
          const { relic } = JSON.parse(code).mcpServers;
          expect(relic).toMatchObject({ command: "relic", args });
          if (client === "Copilot") {
            expect(relic.tools).toEqual(
              id === "review" ? ["check-keys", "run-with-secrets"] : ["check-keys"],
            );
          }
        }
        expect(code).not.toMatch(/RELIC_|--approval|password|token/i);
      }
    });
  }

  test("both machine-readable entry points link setup and skill, but only setup is indexed", () => {
    expect(AGENT_MODES[0].id).toBe("check");
    expect(PUBLIC_SITE_ROUTES).toContain(AGENTS_PATH);
    expect(PUBLIC_SITE_ROUTES).not.toContain(AGENT_SKILL_PATH);
    for (const document of [LLMS_TXT, INDEX_MARKDOWN]) {
      expect(document).toContain(getAbsoluteUrl(AGENTS_PATH));
      expect(document).toContain(getAbsoluteUrl(AGENT_SKILL_PATH));
    }
  });
});
