import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { type JsonFailure, printJsonError } from "./json";

let lines: string[] = [];
let log: { mockRestore: () => void };

beforeEach(() => {
  lines = [];
  log = spyOn(console, "log").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
});

afterEach(() => log.mockRestore());

const printed = () => JSON.parse(lines.join("\n"));

test("an error document is a code and a message", () => {
  printJsonError("failed", "Something broke.");
  expect(printed()).toEqual({ error: { code: "failed", message: "Something broke." } });
});

test("a failure prints its details after the message, in a fixed order", () => {
  printJsonError({
    retryAfterSeconds: 3,
    upgradeUrl: "https://example.test/upgrade",
    confirmationMessage: "Adding a project costs $2/month.",
    confirmation: "payment",
    message: "m",
    code: "invalid_option",
  });
  expect(Object.keys(printed().error)).toEqual([
    "code",
    "message",
    "confirmation",
    "confirmationMessage",
    "upgradeUrl",
    "retryAfterSeconds",
  ]);
});

test("nothing else on a failure object reaches the document", () => {
  const failure = {
    code: "failed",
    message: "m",
    value: "synthetic-plaintext",
    cause: new Error("inner"),
    confirmation: "other",
    retryAfterSeconds: "3",
  } as unknown as JsonFailure;
  printJsonError(failure);
  expect(printed()).toEqual({ error: { code: "failed", message: "m" } });
});
