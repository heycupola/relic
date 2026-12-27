import { describe, expect, test } from "bun:test";
import { EMPTY_VALUE_MESSAGE, INVALID_KEY_MESSAGE, validateBulkImportJson } from "./validate";

describe("validateBulkImportJson", () => {
  test("refuses an empty value", () => {
    const result = validateBulkImportJson([
      { key: "A", value: "" },
      { key: "B", value: "x" },
    ]);
    expect(result.valid).toBe(false);
    expect(result.secrets.map((s) => s.key)).toEqual(["B"]);
    expect(result.errors).toEqual([{ index: 0, field: "value", message: EMPTY_VALUE_MESSAGE }]);
  });

  test("accepts spaces, numbers, and booleans", () => {
    const result = validateBulkImportJson([
      { key: "SPACE", value: " " },
      { key: "ZERO", value: 0 },
      { key: "FALSE", value: false },
    ]);
    expect(result.valid).toBe(true);
    expect(result.secrets.map((s) => [s.value, s.type])).toEqual([
      [" ", "string"],
      [0, "number"],
      [false, "boolean"],
    ]);
  });

  test("keeps the text of the messages", () => {
    expect(INVALID_KEY_MESSAGE).toBe(
      "Invalid key: must contain only letters, numbers, and underscores (1-100 chars)",
    );
    expect(EMPTY_VALUE_MESSAGE).toBe("Value cannot be empty");
    expect(validateBulkImportJson([{ key: "my-key", value: "1" }]).errors).toEqual([
      { index: 0, field: "key", message: INVALID_KEY_MESSAGE },
    ]);
  });
});
