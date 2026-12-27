import { describe, expect, test } from "bun:test";
import { MULTILINE_VALUE_MESSAGE, parseDotenv } from "./env";
import { EMPTY_VALUE_MESSAGE, INVALID_KEY_MESSAGE, isValidKey } from "./validate";

function values(content: string): Record<string, string> {
  const result = parseDotenv(content);
  return Object.fromEntries(result.secrets.map((s) => [s.key, String(s.value)]));
}

describe("parseDotenv", () => {
  test("parses plain assignments and skips comments and blank lines", () => {
    expect(values("# header\n\nAPI_KEY=abc123\n  PORT = 3000\n")).toEqual({
      API_KEY: "abc123",
      PORT: "3000",
    });
  });

  test("strips export prefixes", () => {
    expect(values("export DATABASE_URL=postgres://localhost\nexport\tTOKEN=t")).toEqual({
      DATABASE_URL: "postgres://localhost",
      TOKEN: "t",
    });
  });

  test("strips inline comments from unquoted values only", () => {
    expect(values("A=value # comment\nB=abc#def\nC='quoted # kept' # comment")).toEqual({
      A: "value",
      B: "abc#def",
      C: "quoted # kept",
    });
  });

  test("handles single, double, and backtick quotes", () => {
    expect(values("A='single \\n raw'\nB=\"double\"\nC=`back 'tick' \"quote\"`")).toEqual({
      A: "single \\n raw",
      B: "double",
      C: "back 'tick' \"quote\"",
    });
  });

  test("expands escapes inside double quotes", () => {
    expect(values('A="line1\\nline2\\ttab \\"quoted\\" back\\\\slash \\x"')).toEqual({
      A: 'line1\nline2\ttab "quoted" back\\slash \\x',
    });
  });

  test("supports multiline quoted values and keeps line numbers in sync", () => {
    const content = [
      'PRIVATE_KEY="-----BEGIN KEY-----',
      "abc",
      '-----END KEY-----"',
      "SINGLE='a",
      "b'",
      "bad line",
    ].join("\n");
    const result = parseDotenv(content);
    expect(result.secrets.map((s) => s.key)).toEqual(["PRIVATE_KEY", "SINGLE"]);
    expect(result.secrets[0]?.value).toBe("-----BEGIN KEY-----\nabc\n-----END KEY-----");
    expect(result.secrets[1]?.value).toBe("a\nb");
    expect(result.invalidLines).toEqual([{ line: 6, message: "Expected KEY=value" }]);
  });

  test("reports empty values by line", () => {
    const result = parseDotenv(
      "EMPTY=\nDOUBLE=\"\"\nSINGLE=''\nBACKTICK=``\nSPACES=   # only a comment\nHASH=#x\nOK=1",
    );
    expect(result.secrets.map((s) => s.key)).toEqual(["OK"]);
    expect(result.lines).toEqual([7]);
    expect(result.invalidLines).toEqual(
      [1, 2, 3, 4, 5, 6].map((line) => ({ line, message: EMPTY_VALUE_MESSAGE })),
    );
  });

  test("keeps a quoted value of spaces", () => {
    expect(values('A=" "')).toEqual({ A: " " });
  });

  test("normalizes CRLF line endings and a leading BOM", () => {
    expect(values('\uFEFFA=1\r\nB="x"\r\n')).toEqual({ A: "1", B: "x" });
  });

  test("reports unterminated quotes without the name or the value", () => {
    const result = parseDotenv('OK=1\nBROKEN="super secret\nNEXT=2');
    expect(result.secrets.map((s) => s.key)).toEqual(["OK", "NEXT"]);
    expect(result.invalidLines).toEqual([{ line: 2, message: 'Unterminated " quote' }]);
    expect(JSON.stringify(result.invalidLines)).not.toContain("super secret");
    expect(JSON.stringify(result.invalidLines)).not.toContain("BROKEN");
  });

  test("reports an unterminated quote of each kind", () => {
    const result = parseDotenv("my-key=\"abc\nA='abc\n1B=`abc\nC=1");
    expect(result.secrets.map((s) => s.key)).toEqual(["C"]);
    expect(result.invalidLines).toEqual([
      { line: 1, message: 'Unterminated " quote' },
      { line: 2, message: "Unterminated ' quote" },
      { line: 3, message: "Unterminated ` quote" },
    ]);
  });

  test("reports invalid key names without the name", () => {
    const result = parseDotenv(`my-key=1\nfoo.bar=2\n1ABC=3\n${"A".repeat(101)}=4\nmy-key=\nOK=5`);
    expect(result.secrets.map((s) => s.key)).toEqual(["OK"]);
    expect(result.invalidLines).toEqual(
      [1, 2, 3, 4, 5].map((line) => ({ line, message: INVALID_KEY_MESSAGE })),
    );
  });

  test("consumes a quoted value that spans lines under an invalid name", () => {
    const result = parseDotenv('my-key="a\nB=2"\nC=3');
    expect(result.secrets.map((s) => s.key)).toEqual(["C"]);
    expect(result.lines).toEqual([3]);
    expect(result.invalidLines).toEqual([{ line: 1, message: INVALID_KEY_MESSAGE }]);
  });

  test("reports a value of only equals signs", () => {
    const result = parseDotenv("NAME==\nabc+def/ghi==\nB===  # comment\nQUOTED='='\nURL==x");
    expect(result.secrets.map((s) => [s.key, s.value])).toEqual([
      ["QUOTED", "="],
      ["URL", "=x"],
    ]);
    expect(result.invalidLines).toEqual(
      [1, 2, 3].map((line) => ({ line, message: "Expected KEY=value" })),
    );
  });

  test("gives the line on which each secret starts", () => {
    expect(parseDotenv("A=1\nB=2").lines).toEqual([1, 2]);
    expect(parseDotenv('A="1\n2\n3"\nB=2').lines).toEqual([1, 4]);

    const mixed = parseDotenv(
      "\uFEFF# header\r\n\r\nA=1\r\nbad\r\nB='x\r\ny' # c\r\nC=\r\nD=4\r\n",
    );
    expect(mixed.secrets.map((s) => s.key)).toEqual(["A", "B", "D"]);
    expect(mixed.lines).toEqual([3, 5, 8]);
    expect(mixed.invalidLines.map((l) => l.line)).toEqual([4, 7]);
  });

  test("detects value types like the TUI parser", () => {
    const result = parseDotenv("A=true\nB=42\nC=hello");
    expect(result.secrets.map((s) => s.type)).toEqual(["boolean", "number", "string"]);
  });
});

const PEM_START = "PRIVATE_KEY=-----BEGIN RSA PRIVATE KEY-----";
const PEM_END = "-----END RSA PRIVATE KEY-----";
const PEM_BODY = [
  "SYNTHETICbodyLineOne0123456789abcdef",
  "SYNTHETICbody+LineTwo/0123456789abcd",
  "SYNTHETICtailOne=",
  "SYNTHETICtailTwo==",
  "SYNTHETIC+tail/Three=",
  "SYNTHETIC+tail/Four==",
];

describe("parseDotenv with an unquoted PEM block", () => {
  test("reports the block once, at its first line", () => {
    const result = parseDotenv([PEM_START, ...PEM_BODY, `  ${PEM_END} `, "OTHER=1"].join("\n"));
    expect(result.secrets).toEqual([{ key: "OTHER", value: "1", type: "number" }]);
    expect(result.lines).toEqual([9]);
    expect(result.invalidLines).toEqual([{ line: 1, message: MULTILINE_VALUE_MESSAGE }]);
  });

  test("handles a block that ends the file", () => {
    const result = parseDotenv(["A=1", PEM_START, ...PEM_BODY, PEM_END].join("\n"));
    expect(result.secrets.map((s) => s.key)).toEqual(["A"]);
    expect(result.invalidLines).toEqual([{ line: 2, message: MULTILINE_VALUE_MESSAGE }]);
  });

  test("handles a block whose only body line ends in =", () => {
    const result = parseDotenv([PEM_START, "SYNTHETICtail=", PEM_END, "OTHER=1"].join("\n"));
    expect(result.secrets.map((s) => s.key)).toEqual(["OTHER"]);
    expect(result.lines).toEqual([4]);
    expect(result.invalidLines).toEqual([{ line: 1, message: MULTILINE_VALUE_MESSAGE }]);
  });

  test("hides no assignment below a header that has no END line of its own", () => {
    const result = parseDotenv(
      [
        "A=-----BEGIN CERTIFICATE-----",
        "B=1",
        'C="-----BEGIN CERTIFICATE-----',
        "SYNTHETICbodyLineOne0123456789abcdef",
        "-----END CERTIFICATE-----",
        '"',
        "D=2",
      ].join("\n"),
    );
    expect(result.secrets.map((s) => s.key)).toEqual(["B", "C", "D"]);
    expect(result.lines).toEqual([2, 3, 7]);
    expect(result.invalidLines).toEqual([{ line: 1, message: MULTILINE_VALUE_MESSAGE }]);
  });

  test.each([
    ["no END line", []],
    ["an END line with another label", ["-----END CERTIFICATE-----"]],
  ])("reports every line of a block with %s", (_, end) => {
    const result = parseDotenv([PEM_START, ...PEM_BODY, "OTHER=1", ...end].join("\n"));
    expect(result.secrets.map((s) => s.key)).toEqual(["OTHER"]);
    expect(result.lines).toEqual([8]);
    expect(result.invalidLines).toEqual([
      { line: 1, message: MULTILINE_VALUE_MESSAGE },
      { line: 2, message: "Expected KEY=value" },
      { line: 3, message: "Expected KEY=value" },
      { line: 4, message: EMPTY_VALUE_MESSAGE },
      { line: 5, message: "Expected KEY=value" },
      { line: 6, message: INVALID_KEY_MESSAGE },
      { line: 7, message: "Expected KEY=value" },
      ...end.map(() => ({ line: 9, message: "Expected KEY=value" })),
    ]);
  });
});

describe("parseDotenv never repeats the text of a line it does not import", () => {
  const MESSAGES = [
    "Expected KEY=value",
    MULTILINE_VALUE_MESSAGE,
    INVALID_KEY_MESSAGE,
    EMPTY_VALUE_MESSAGE,
    'Unterminated " quote',
  ];

  // The names each input may give; every other piece of it must stay out of the result.
  const inputs: { content: string; keys?: string[] }[] = [
    { content: [PEM_START, ...PEM_BODY, PEM_END, "OTHER=1"].join("\n"), keys: ["OTHER"] },
    { content: [PEM_START, ...PEM_BODY, "OTHER=1"].join("\n"), keys: ["OTHER"] },
    { content: [PEM_START, "SYNTHETICtail=", PEM_END].join("\n") },
    { content: PEM_BODY.join("\n") },
    { content: 'my-key="a\nB=2"\nC=3', keys: ["C"] },
    { content: "abc+def/ghi==" },
    { content: "my-key=1" },
    { content: "1ABC=2" },
    { content: "A=" },
    { content: 'A=""' },
    { content: "A==" },
    { content: "A= # only a comment" },
    { content: 'my-key="SYNTHETICvalue' },
    { content: 'A="SYNTHETICvalue' },
  ];

  test.each(inputs)("%j", ({ content, keys = [] }) => {
    const result = parseDotenv(content);
    expect(result.secrets.map((s) => s.key)).toEqual(keys);
    expect(result.secrets.every((s) => isValidKey(s.key))).toBe(true);
    expect(result.lines).toHaveLength(result.secrets.length);
    for (const { message } of result.invalidLines) {
      expect(MESSAGES).toContain(message);
    }
  });
});
