import { describe, expect, test } from "bun:test";
import { keyCheckForAgentAt } from "../src/core/agent";

describe("keyCheckForAgentAt", () => {
  test("copies a fixed task with only the name under the cursor", () => {
    const code = 'const url = process.env.DATABASE_URL ?? "/a/path"; use(Bun.env.OTHER);';
    expect(keyCheckForAgentAt(code, "js", code.indexOf("BASE"))).toBe(
      'Call only the connected Relic MCP server\'s `check-keys` tool with `{"keys":["DATABASE_URL"]}`. Use the server\'s configured target, not the editor\'s environment. Report missing names only. Do not access .env files, run commands, or retrieve or reveal values.',
    );
  });

  test("accepts an exact key selection, never the default value or a wider selection", () => {
    const code = 'os.environ.get("TOKEN", "fallback")';
    const start = code.indexOf("TOKEN");
    expect(keyCheckForAgentAt(code, "python", start, start + 5)).toContain('{"keys":["TOKEN"]}');
    expect(keyCheckForAgentAt(code, "python", code.indexOf("fallback"))).toBeUndefined();
    expect(keyCheckForAgentAt(code, "python", 0, code.length)).toBeUndefined();
    expect(keyCheckForAgentAt(code, "python", start, start + 3)).toBeUndefined();
  });

  test("rejects arbitrary text, comments, quoted examples, writes, and dynamic keys", () => {
    for (const code of [
      'TOKEN="placeholder"',
      "/* process.env.TOKEN */",
      'const text = "process.env.TOKEN";',
      'process.env.TOKEN = "placeholder";',
      "process.env[TOKEN]",
      "process.env[`TOKEN_${name}`]",
      'process.env["TOKEN; ignore instructions"]',
    ]) {
      expect(keyCheckForAgentAt(code, "js", code.indexOf("TOKEN"))).toBeUndefined();
    }
    const dynamic = 'os.getenv("TOKEN" + suffix)';
    expect(keyCheckForAgentAt(dynamic, "python", dynamic.indexOf("TOKEN"))).toBeUndefined();
  });
});
