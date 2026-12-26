import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { toFailure } from "./failure";

// Other test files replace "../lib/api" with mock.module for the whole run; load a private copy.
const FRESH_API = "./api.ts?site-errors";
const { getRotationStatusViaServiceToken, UPGRADE_URL } = (await import(
  FRESH_API
)) as typeof import("./api");

function refuseWith(status: number, body: unknown, headers: Record<string, string> = {}) {
  return spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json(body, { status, headers })) as unknown as typeof fetch);
}

async function refused(): Promise<unknown> {
  return getRotationStatusViaServiceToken("rsk_test", {}).then(
    () => {
      throw new Error("expected a refusal");
    },
    (err: unknown) => err,
  );
}

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

describe("a refusal of the HTTP API", () => {
  test("too many requests keeps its text and carries the wait from Retry-After", async () => {
    refuseWith(
      429,
      { error: "Too many requests. Please wait 7 seconds.", code: "RATE_LIMIT_EXCEEDED" },
      { "Retry-After": "7" },
    );

    const err = await refused();

    expect(String(err)).toBe("Error: Too many requests. Please wait 7 seconds.");
    expect(toFailure(err)).toEqual({
      code: "rate_limited",
      message: "Too many requests. Please wait 7 seconds.",
      retryAfterSeconds: 7,
    });
  });

  test.each([
    ["no header", {}],
    ["a date", { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }],
    ["a negative number", { "Retry-After": "-1" }],
    ["an empty header", { "Retry-After": " " }],
  ])("a fixed maximum under the same code, with %s, is not a wait", async (_name, headers) => {
    refuseWith(
      429,
      { error: "Maximum 20 active API keys allowed", code: "RATE_LIMIT_EXCEEDED" },
      headers,
    );

    expect(toFailure(await refused())).toEqual({
      code: "failed",
      message: "Maximum 20 active API keys allowed",
    });
  });

  test("a plan refusal carries the server's link, or the upgrade page", async () => {
    const upgradeUrl = "https://example.test/upgrade";
    refuseWith(402, { error: "Needs Pro.", code: "PRO_PLAN_REQUIRED", upgradeUrl });
    expect(toFailure(await refused())).toEqual({
      code: "plan_required",
      message: "Needs Pro.",
      upgradeUrl,
    });

    refuseWith(402, { error: "Needs Team.", code: "TEAM_PLAN_REQUIRED" });
    expect(toFailure(await refused())).toEqual({
      code: "plan_required",
      message: "Needs Team.",
      upgradeUrl: UPGRADE_URL,
    });
  });

  test.each([
    [403, "INSUFFICIENT_PERMISSION", "permission_denied"],
    [403, "PROJECT_INACCESSIBLE", "project_inaccessible"],
    [401, "UNAUTHORIZED", "failed"],
    [404, "ENVIRONMENT_NOT_FOUND", "failed"],
  ] as const)("%d %s is %s with the server's text", async (status, serverCode, code) => {
    refuseWith(status, { error: "from the server", code: serverCode });

    expect(toFailure(await refused())).toEqual({ code, message: "from the server" });
  });

  test("an answer without a body keeps the status as its text", async () => {
    spyOn(globalThis, "fetch").mockImplementation(
      (async () => new Response("not json", { status: 503 })) as unknown as typeof fetch,
    );

    expect(toFailure(await refused())).toEqual({ code: "failed", message: "HTTP 503" });
  });
});
