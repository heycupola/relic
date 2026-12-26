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
import { sharedFailure, toFailure, toJsonFailure } from "./failure";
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
});

test("a token refresh that did not reach the server is not an auth error", () => {
  expect(isAuthError(new AuthNetworkError())).toBe(false);
  expect(isAuthError(new InvalidJwtError())).toBe(true);
  expect(getErrorMessage(new AuthNetworkError())).toBe("Couldn't reach Relic (network error).");
});
