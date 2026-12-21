import { describe, expect, test } from "bun:test";
import { buildSecretPatterns } from "../guard/patterns";
import { scanLogText } from "./logs";
import { groupMatchesByLine, scanText } from "./text";

const STRIPE_KEY = "[REDACTED:stripe-secret-token]";
const DB_PASSWORD = "[REDACTED:password]";

const PATTERNS = buildSecretPatterns([
  { key: "STRIPE_KEY", value: STRIPE_KEY, environment: "production" },
  { key: "DB_PASSWORD", value: DB_PASSWORD, environment: "production" },
]);

describe("scanText", () => {
  test("finds values and reports line numbers and key names only", () => {
    const text = [
      "starting build",
      `export STRIPE_KEY=${STRIPE_KEY}`,
      "ok",
      `db=${DB_PASSWORD} and again ${DB_PASSWORD}`,
    ].join("\n");

    const matches = scanText(text, PATTERNS);
    const grouped = groupMatchesByLine(matches);

    expect(grouped).toEqual([
      {
        line: 2,
        secrets: [{ key: "STRIPE_KEY", environment: "production" }],
      },
      {
        line: 4,
        secrets: [{ key: "DB_PASSWORD", environment: "production" }],
      },
    ]);
    expect(JSON.stringify(matches)).not.toContain(STRIPE_KEY);
    expect(JSON.stringify(matches)).not.toContain(DB_PASSWORD);
  });

  test("supports multi-line secret values and a line offset", () => {
    const pem = "-----BEGIN KEY-----\nabcdefghijklmnop\n-----END KEY-----";
    const patterns = buildSecretPatterns([
      { key: "SIGNING_KEY", value: pem, environment: "production" },
    ]);

    const matches = scanText(`prefix\n${pem}\nsuffix`, patterns, { startLine: 10 });

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      line: 11,
      secrets: [{ key: "SIGNING_KEY", environment: "production" }],
    });
  });

  test("reports nothing for empty text or empty patterns", () => {
    expect(scanText("", PATTERNS)).toEqual([]);
    expect(scanText(`value ${STRIPE_KEY}`, { values: [], sources: [], skipped: 0 })).toEqual([]);
  });
});

describe("scanLogText", () => {
  test("counts lines and bytes without echoing the value", () => {
    const text = `line one\n${STRIPE_KEY}\n`;
    const result = scanLogText("ci.log", text, PATTERNS);

    expect(result.source).toBe("ci.log");
    expect(result.lines).toBe(2);
    expect(result.bytes).toBe(new TextEncoder().encode(text).length);
    expect(result.findings).toEqual([
      { line: 2, secrets: [{ key: "STRIPE_KEY", environment: "production" }] },
    ]);
    expect(JSON.stringify(result)).not.toContain(STRIPE_KEY);
  });
});
