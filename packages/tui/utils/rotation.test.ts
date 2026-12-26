import { describe, expect, test } from "bun:test";
import { formatPolicyLabel, getSecretRotationBadge, parsePolicyInput } from "./rotation";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 9);

describe("getSecretRotationBadge", () => {
  test("shows the age alone when no policy applies", () => {
    expect(getSecretRotationBadge({ valueChangedAt: NOW - 412 * DAY_MS }, undefined, NOW)).toEqual({
      text: "412d",
      label: null,
      tone: "muted",
      status: "no_policy",
    });
  });

  test("flags overdue and due-soon secrets", () => {
    expect(getSecretRotationBadge({ valueChangedAt: NOW - 100 * DAY_MS }, 90, NOW)).toEqual({
      text: "100d",
      label: "overdue",
      tone: "error",
      status: "overdue",
    });
    expect(getSecretRotationBadge({ valueChangedAt: NOW - 80 * DAY_MS }, 90, NOW)).toEqual({
      text: "80d",
      label: "due soon",
      tone: "warning",
      status: "due_soon",
    });
  });

  test("prefers the secret policy over the environment policy", () => {
    const badge = getSecretRotationBadge(
      { valueChangedAt: NOW - 100 * DAY_MS, rotateEveryDays: 365 },
      90,
      NOW,
    );
    expect(badge?.status).toBe("ok");
    expect(badge?.label).toBeNull();
  });

  test("renders fresh secrets as under a day", () => {
    expect(getSecretRotationBadge({ valueChangedAt: NOW - 1000 }, undefined, NOW)?.text).toBe(
      "<1d",
    );
  });

  test("returns null when the backend did not send an age", () => {
    expect(getSecretRotationBadge({}, 90, NOW)).toBeNull();
  });
});

describe("parsePolicyInput", () => {
  test("parses whole days", () => {
    expect(parsePolicyInput(" 90 ")).toEqual({ ok: true, rotateEveryDays: 90 });
  });

  test("treats 0 and off as clear", () => {
    expect(parsePolicyInput("0")).toEqual({ ok: true, rotateEveryDays: null });
    expect(parsePolicyInput("OFF")).toEqual({ ok: true, rotateEveryDays: null });
  });

  test("rejects invalid input", () => {
    for (const input of ["-1", "1.5", "abc", "3651"]) {
      expect(parsePolicyInput(input).ok).toBe(false);
    }
  });
});

describe("formatPolicyLabel", () => {
  test("formats a policy or nothing", () => {
    expect(formatPolicyLabel(90)).toBe("90d");
    expect(formatPolicyLabel(undefined)).toBeNull();
  });
});
