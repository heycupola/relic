import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { formatRunErrorMessage, parseConvexError, printNotLoggedIn } from "./cli";
import { capturePrinter } from "./ui.capture";

describe("parseConvexError", () => {
  test("extracts structured ConvexError data", () => {
    const error = new ConvexError({
      code: "PROJECT_NOT_FOUND",
      message: "Project not found",
    });

    expect(parseConvexError(error)).toEqual({
      code: "PROJECT_NOT_FOUND",
      message: "Project not found",
    });
  });

  test("extracts stringified structured ConvexError data", () => {
    const error = new ConvexError(
      JSON.stringify({
        code: "ENVIRONMENT_NOT_FOUND",
        message: "Environment not found",
      }),
    );

    expect(parseConvexError(error)).toEqual({
      code: "ENVIRONMENT_NOT_FOUND",
      message: "Environment not found",
    });
  });

  test("falls back to plain Error messages", () => {
    expect(parseConvexError(new Error("Unexpected failure"))).toEqual({
      message: "Unexpected failure",
    });
  });
});

describe("formatRunErrorMessage", () => {
  test("adds an actionable hint for missing environments", () => {
    const error = new ConvexError({
      code: "ENVIRONMENT_NOT_FOUND",
      message: "Environment not found",
    });

    expect(formatRunErrorMessage(error)).toBe(
      "Environment not found. Open the TUI with `relic` to create it, or use `relic run -e <name>` with an existing environment.",
    );
  });

  test("normalizes missing environment punctuation before adding the hint", () => {
    const error = new ConvexError({
      code: "ENVIRONMENT_NOT_FOUND",
      message: "Environment not found.",
    });

    expect(formatRunErrorMessage(error)).toBe(
      "Environment not found. Open the TUI with `relic` to create it, or use `relic run -e <name>` with an existing environment.",
    );
  });

  test("does not add a hint for unrelated structured errors", () => {
    const error = new ConvexError({
      code: "PROJECT_NOT_FOUND",
      message: "Project not found",
    });

    expect(formatRunErrorMessage(error)).toBe("Project not found");
  });

  test("passes plain Error messages through", () => {
    expect(formatRunErrorMessage(new Error("No secrets found"))).toBe("No secrets found");
  });
});

describe("printNotLoggedIn", () => {
  test("says what is wrong and the next step in one status line", () => {
    const { lines, to } = capturePrinter();
    printNotLoggedIn(to);

    expect(lines).toEqual([expect.stringMatching(/^\S Not logged in\. Run relic login first\.$/)]);
  });
});
