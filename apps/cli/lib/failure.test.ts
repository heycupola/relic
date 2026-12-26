import { beforeAll, describe, expect, test } from "bun:test";
import { AuthNetworkError, InvalidJwtError } from "@repo/auth";
import {
  createUserKeys,
  CryptoError,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import { ConvexError } from "convex/values";
import { NetworkError } from "./api";
import {
  getErrorMessage,
  isAuthError,
  NO_KEYS_HISTORY_MESSAGE,
  NO_KEYS_MESSAGE,
  NO_PASSWORD_AVAILABLE_MESSAGE,
  NO_PASSWORD_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
} from "./cli";
import { ProjectKeyError } from "./crypto";
import { serverRefusal, sharedFailure, toFailure, toJsonFailure } from "./failure";
import { ResourceCommandError } from "./resources";

function convexError(code: string, message = "from the server"): ConvexError<string> {
  return new ConvexError(JSON.stringify({ code, message }));
}

describe("sharedFailure", () => {
  let keys: SerializedKeyPair;

  beforeAll(async () => {
    keys = await createUserKeys("Synthetic password 123!");
  });

  test("an unreachable server is a network failure with its own message", () => {
    for (const err of [new AuthNetworkError("refresh"), new NetworkError("request")]) {
      expect(sharedFailure(err)).toEqual({ code: "network", message: err.message });
    }
    expect(sharedFailure(new Error("batch 2", { cause: new NetworkError("request") }))).toEqual({
      code: "network",
      message: "request",
    });
  });

  test("a missing or refused session is not_logged_in", () => {
    for (const err of [
      new InvalidJwtError(),
      convexError("UNAUTHORIZED"),
      new Error(NOT_LOGGED_IN_MESSAGE),
    ]) {
      expect(sharedFailure(err)).toEqual({
        code: "not_logged_in",
        message: NOT_LOGGED_IN_MESSAGE,
      });
    }
  });

  test("the crypto package's own wrong password error is password_incorrect", async () => {
    const err = await decryptPrivateKeyWithPassword(
      keys.encryptedPrivateKey,
      "Synthetic wrong password 1!",
      keys.salt,
    ).catch((error: unknown) => error);
    expect(sharedFailure(err)?.code).toBe("password_incorrect");
    expect(sharedFailure(new Error("wrapped", { cause: err }))?.code).toBe("password_incorrect");
    expect(sharedFailure(new ProjectKeyError("unwrap failed", "UNKNOWN", err as Error))?.code).toBe(
      "password_incorrect",
    );
  });

  test("a project key error for a wrong password keeps its message", () => {
    expect(sharedFailure(new ProjectKeyError("Wrong one.", "DECRYPTION_FAILED"))).toEqual({
      code: "password_incorrect",
      message: "Wrong one.",
    });
  });

  test("other decryption failures are not a wrong password", () => {
    for (const message of [
      "RSA decryption failed",
      "AES decryption failed",
      "Failed to decrypt service account private key - invalid token or corrupted data",
    ]) {
      const err = new CryptoError("DECRYPTION_FAILED", message);
      expect(sharedFailure(err)).toBeNull();
      expect(sharedFailure(new ProjectKeyError("unwrap failed", "UNKNOWN", err))).toBeNull();
    }
  });

  test("no stored password and no keys, whatever class carries the text", () => {
    expect(sharedFailure(new ProjectKeyError("any", "NO_PASSWORD"))?.code).toBe(
      "password_required",
    );
    for (const message of [NO_PASSWORD_MESSAGE, NO_PASSWORD_AVAILABLE_MESSAGE]) {
      expect(sharedFailure(new Error(message))).toEqual({ code: "password_required", message });
    }
    for (const message of [NO_KEYS_MESSAGE, NO_KEYS_HISTORY_MESSAGE]) {
      expect(sharedFailure(new ResourceCommandError(message))).toEqual({
        code: "no_keys",
        message,
      });
    }
  });

  test("anything else is the command's own", () => {
    const loop = new Error("loop");
    loop.cause = loop;
    for (const err of [loop, new Error("No password"), "text", null, undefined]) {
      expect(sharedFailure(err)).toBeNull();
    }
  });
});

describe("toFailure", () => {
  test("a shared failure wins over the error's own code", () => {
    expect(toFailure(new ResourceCommandError(NO_KEYS_MESSAGE, "failed")).code).toBe("no_keys");
  });

  test("keeps a known code and ignores an unknown one", () => {
    expect(toFailure(new ResourceCommandError("Pass --org.", "invalid_option"))).toEqual({
      code: "invalid_option",
      message: "Pass --org.",
    });
    expect(toFailure(Object.assign(new Error("gone"), { code: "ENOENT" }))).toEqual({
      code: "failed",
      message: "gone",
    });
  });

  test.each([
    ["PROJECT_NOT_FOUND", "project_not_found"],
    ["ENVIRONMENT_NOT_FOUND", "environment_not_found"],
    ["FOLDER_NOT_FOUND", "folder_not_found"],
    ["SECRET_NOT_FOUND", "secret_not_found"],
    ["INVALID_ARGUMENTS", "invalid_option"],
    ["SOMETHING_ELSE", "failed"],
  ] as const)("maps the backend's %s to %s", (code, expected) => {
    expect(toFailure(convexError(code))).toEqual({ code: expected, message: "from the server" });
  });

  test("uses the fallback only without a message", () => {
    expect(toFailure(new Error("boom"), "fallback").message).toBe("boom");
    expect(toFailure(new Error(""), "fallback").message).toBe("fallback");
    expect(toFailure(undefined, "fallback").message).toBe("fallback");
  });

  test.each([
    ["PROTECTED_ENVIRONMENT_ACCESS_REQUIRED", "grant_required"],
    ["INSUFFICIENT_PERMISSION", "permission_denied"],
    ["INSUFFICIENT_ROLE", "permission_denied"],
    ["PROJECT_INACCESSIBLE", "project_inaccessible"],
    ["PRO_PLAN_REQUIRED", "plan_required"],
    ["TEAM_PLAN_REQUIRED", "plan_required"],
    ["PROTECTED_ENVIRONMENT_PRO_REQUIRED", "plan_required"],
    ["PROJECTS_LIMIT_REACHED", "plan_required"],
    ["PROJECT_SHARES_LIMIT_REACHED", "plan_required"],
  ] as const)("names the server's refusal %s as %s", (code, expected) => {
    expect(toFailure(convexError(code))).toEqual({ code: expected, message: "from the server" });
  });

  test("the limit of an environment and an inherited name are not refusals", () => {
    for (const code of ["ENVIRONMENT_LIMIT_REACHED", "constructor", "toString", "__proto__"]) {
      expect(toFailure(convexError(code)).code).toBe("failed");
      expect(serverRefusal(convexError(code))).toBeNull();
    }
  });

  test("carries the details of a command's own error, and only those", () => {
    const err = Object.assign(
      new ResourceCommandError("Costs $2. Re-run with --yes.", "invalid_option"),
      {
        details: { confirmation: "payment", confirmationMessage: "Costs $2.", stack: "no" },
      },
    );
    expect(toFailure(err)).toEqual({
      code: "invalid_option",
      message: "Costs $2. Re-run with --yes.",
      confirmation: "payment",
      confirmationMessage: "Costs $2.",
    });
    const odd = Object.assign(new ResourceCommandError("x", "failed"), {
      details: { confirmation: "other", upgradeUrl: 7, retryAfterSeconds: "3" },
    });
    expect(toFailure(odd)).toEqual({ code: "failed", message: "x" });
  });
});

describe("serverRefusal", () => {
  const refusal = (data: Record<string, unknown>) =>
    serverRefusal(new ConvexError({ message: "from the server", ...data }));

  test("too many requests always says how long to wait", () => {
    expect(refusal({ code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 12 })).toEqual({
      code: "rate_limited",
      message: "from the server",
      retryAfterSeconds: 12,
    });
    expect(
      refusal({ code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 0.2 })?.retryAfterSeconds,
    ).toBe(1);
    expect(refusal({ code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 0 })?.retryAfterSeconds).toBe(
      0,
    );
  });

  test("a fixed maximum under the same server code is not a wait", () => {
    for (const retryAfterSeconds of [undefined, -3, "12", null, Number.NaN, Infinity]) {
      const err = new ConvexError({
        code: "RATE_LIMIT_EXCEEDED",
        message: "Maximum 20 active service accounts per project",
        retryAfterSeconds,
      });
      expect(serverRefusal(err)).toBeNull();
      expect(toFailure(err)).toEqual({
        code: "failed",
        message: "Maximum 20 active service accounts per project",
      });
    }
  });

  test("passes on a link only for a plan, and only a web address", () => {
    const upgradeUrl = "https://example.test/upgrade";
    expect(refusal({ code: "PRO_PLAN_REQUIRED", upgradeUrl })?.upgradeUrl).toBe(upgradeUrl);
    expect(refusal({ code: "INSUFFICIENT_PERMISSION", upgradeUrl })).not.toHaveProperty(
      "upgradeUrl",
    );
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", 7, ""]) {
      expect(refusal({ code: "PRO_PLAN_REQUIRED", upgradeUrl: bad })).not.toHaveProperty(
        "upgradeUrl",
      );
    }
  });

  test("reads an error that the server sent as text", () => {
    const err = new ConvexError(
      JSON.stringify({ code: "PROJECT_INACCESSIBLE", message: "Archived" }),
    );
    expect(serverRefusal(err)).toEqual({ code: "project_inaccessible", message: "Archived" });
  });

  test("names a refusal of the HTTP API by the data on its error", () => {
    const http = (message: string, serverError: unknown) =>
      Object.assign(new Error(message), { serverError });

    expect(
      serverRefusal(
        http("Service accounts require a Pro plan.", {
          code: "PRO_PLAN_REQUIRED",
          upgradeUrl: "https://example.test/upgrade",
        }),
      ),
    ).toEqual({
      code: "plan_required",
      message: "Service accounts require a Pro plan.",
      upgradeUrl: "https://example.test/upgrade",
    });
    expect(
      toFailure(http("Too many requests.", { code: "RATE_LIMIT_EXCEEDED", retryAfterSeconds: 7 })),
    ).toEqual({ code: "rate_limited", message: "Too many requests.", retryAfterSeconds: 7 });
    expect(
      toJsonFailure(http("Archived", { code: "PROJECT_INACCESSIBLE" }), {
        code: "failed",
        message: "Could not export.",
      }),
    ).toEqual({ code: "project_inaccessible", message: "Could not export." });

    for (const serverError of [
      undefined,
      null,
      "PRO_PLAN_REQUIRED",
      {},
      { code: "UNAUTHORIZED" },
    ]) {
      expect(serverRefusal(http("x", serverError))).toBeNull();
      expect(toFailure(http("x", serverError))).toEqual({ code: "failed", message: "x" });
    }
  });

  test("is null for other errors", () => {
    for (const err of [
      new Error("x"),
      convexError("SECRET_NOT_FOUND"),
      new NetworkError("x"),
      null,
    ]) {
      expect(serverRefusal(err)).toBeNull();
    }
  });
});

describe("toJsonFailure", () => {
  test("keeps the command's message, except for an unreachable server", () => {
    const own = { code: "failed", message: "Generic text." } as const;
    expect(toJsonFailure(new Error("x"), own)).toEqual(own);
    expect(toJsonFailure(new Error(NO_KEYS_MESSAGE), own)).toEqual({
      code: "no_keys",
      message: "Generic text.",
    });
    for (const err of [new NetworkError("request"), new AuthNetworkError("request")]) {
      expect(toJsonFailure(err, own)).toEqual({ code: "network", message: "request" });
    }
  });

  test("names a server refusal that the command left as failed, with the command's message", () => {
    const err = new ConvexError({
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many requests. Please wait 4 seconds.",
      retryAfterSeconds: 4,
    });
    expect(toJsonFailure(err, { code: "failed", message: "Could not save." })).toEqual({
      code: "rate_limited",
      message: "Could not save.",
      retryAfterSeconds: 4,
    });
  });

  test("keeps a code and details that the command chose itself", () => {
    const own = {
      code: "plan_required",
      message: "Pro is required. Upgrade at: https://example.test/checkout",
      upgradeUrl: "https://example.test/checkout",
    } as const;
    expect(toJsonFailure(convexError("INSUFFICIENT_PERMISSION"), own)).toEqual(own);
    expect(toJsonFailure(new Error("x"), own)).toEqual(own);
  });
});

test("a token refresh that did not reach the server is not an auth error", () => {
  expect(isAuthError(new AuthNetworkError())).toBe(false);
  expect(isAuthError(new InvalidJwtError())).toBe(true);
  expect(getErrorMessage(new AuthNetworkError())).toBe("Couldn't reach Relic (network error).");
});
