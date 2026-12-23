import { describe, expect, test } from "bun:test";
import { passkeyMessage, validPasskeyName } from "./passkeys";

describe("account passkeys", () => {
  test("allows descriptive labels but refuses empty, oversized and invisible control text", () => {
    expect(validPasskeyName("  Zoë’s work laptop  ")).toBe(true);
    expect(validPasskeyName("a".repeat(64))).toBe(true);
    for (const invalid of ["", "   ", "a".repeat(65), "a\nb", "a\u202eb"]) {
      expect(validPasskeyName(invalid)).toBe(false);
    }
  });

  test("distinguishes a cancelled prompt, a duplicate device and an old session", () => {
    expect(passkeyMessage({ name: "NotAllowedError" }, "sign-in")).toContain("cancelled");
    expect(passkeyMessage({ code: "AUTH_CANCELLED" }, "sign-in")).toContain("timed out");
    expect(passkeyMessage({ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" }, "add")).toContain(
      "already registered",
    );
    expect(passkeyMessage({ code: "SESSION_NOT_FRESH" }, "remove")).toContain("sign back in");
    expect(passkeyMessage({ code: "USER_VERIFICATION_REQUIRED" }, "add")).toContain("PIN");
  });

  test("never displays internal verification details or confirms whether a passkey exists", () => {
    const raw = "synthetic private diagnostic";
    const failure = { message: raw, code: "PASSKEY_NOT_FOUND" };
    expect(passkeyMessage(failure, "sign-in")).toBe(passkeyMessage(null, "sign-in"));
    for (const action of ["add", "sign-in", "rename", "remove", "list"] as const) {
      expect(passkeyMessage(failure, action)).not.toContain(raw);
    }
  });
});
