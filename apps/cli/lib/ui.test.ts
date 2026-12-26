import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { stripVTControlCharacters as plain } from "node:util";
import { DOT_BANG, DOT_CROSS, DOT_POINT, DOT_TICK } from "@repo/tui/utils/dots";
import * as ui from "./ui";

const tty: ui.Stream = { isTTY: true, columns: 80 };
const pipe: ui.Stream = { isTTY: false };

// ora reads these each time it is asked, so a test can stand in for any terminal.
const saved = { TERM: process.env.TERM, CI: process.env.CI };

function environment(term: string, ci = false): void {
  process.env.TERM = term;
  if (ci) process.env.CI = "true";
  else delete process.env.CI;
}

beforeEach(() => environment("xterm-256color"));

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("glyph", () => {
  test("is the dot drawing in a terminal with Unicode", () => {
    expect(plain(ui.glyph("ok", tty))).toBe(DOT_TICK);
    expect(plain(ui.glyph("fail", tty))).toBe(DOT_CROSS);
    expect(plain(ui.glyph("warn", tty))).toBe(DOT_BANG);
    expect(plain(ui.glyph("note", tty))).toBe(DOT_POINT);
  });

  test("is the symbol ora prints in a log or a pipe", () => {
    expect(
      (["ok", "fail", "warn", "note"] as const).map((kind) => plain(ui.glyph(kind, pipe))),
    ).toEqual(["✔", "✖", "⚠", "ℹ"]);
  });

  test("is the symbol in CI and in a dumb terminal, where ora does not animate", () => {
    environment("xterm-256color", true);
    expect(plain(ui.glyph("ok", tty))).toBe("✔");
    environment("dumb");
    expect(plain(ui.glyph("fail", tty))).toBe("✖");
  });

  test.skipIf(process.platform === "win32")("is plain where there is no Unicode", () => {
    environment("linux");
    expect(
      (["ok", "fail", "warn", "note"] as const).map((kind) => plain(ui.glyph(kind, tty))),
    ).toEqual(["√", "×", "‼", "i"]);
  });
});

describe("width, truncate and wrap", () => {
  test("width counts cells, not color codes", () => {
    expect(ui.width("\u001B[31mabc\u001B[39m")).toBe(3);
    expect(ui.width(DOT_TICK)).toBe(3);
    expect(ui.width("日本")).toBe(4);
  });

  test("terminalWidth is the columns of a terminal and nothing elsewhere", () => {
    expect(ui.terminalWidth({ isTTY: true, columns: 120 })).toBe(120);
    expect(ui.terminalWidth({ isTTY: false, columns: 120 })).toBeUndefined();
    expect(ui.terminalWidth({ isTTY: true, columns: 0 })).toBeUndefined();
    expect(ui.terminalWidth({})).toBeUndefined();
  });

  test("truncate cuts to the cells it is given and marks the cut", () => {
    expect(ui.truncate("short", 10)).toBe("short");
    expect(ui.truncate("production", 10)).toBe("production");
    expect(ui.truncate("production", 6)).toBe("produ…");
    expect(ui.truncate("日本語テキスト", 5)).toBe("日本…");
  });

  test("wrap breaks at spaces", () => {
    expect(ui.wrap("", 10)).toEqual([]);
    expect(ui.wrap("one two three four", 9)).toEqual(["one two", "three", "four"]);
    expect(ui.wrap("https://example.com/a/long/path next", 10)).toEqual([
      "https://example.com/a/long/path",
      "next",
    ]);
  });

  test("wrap keeps a command on one line", () => {
    expect(ui.wrap("Run `relic telemetry disable` to opt out", 20)).toEqual([
      "Run",
      "`relic telemetry disable`",
      "to opt out",
    ]);
  });

  test("wrap keeps paragraphs and their indentation", () => {
    expect(ui.wrap("a b\n\n  indented words here", 12)).toEqual([
      "a b",
      "",
      "  indented",
      "  words here",
    ]);
  });
});

describe("plural", () => {
  test("counts with the right word", () => {
    expect(ui.plural(1, "secret")).toBe("1 secret");
    expect(ui.plural(0, "secret")).toBe("0 secrets");
    expect(ui.plural(8, "secret")).toBe("8 secrets");
    expect(ui.plural(2, "policy", "policies")).toBe("2 policies");
  });
});

describe("splitMessage", () => {
  test("a single sentence loses its period", () => {
    expect(ui.splitMessage("Logged out")).toEqual(["Logged out", ""]);
    expect(ui.splitMessage("Logged out.")).toEqual(["Logged out", ""]);
    expect(ui.splitMessage("Loading...")).toEqual(["Loading...", ""]);
  });

  test("the first sentence is the head and the rest is the detail", () => {
    expect(ui.splitMessage("The code expired. Run `relic login` again.")).toEqual([
      "The code expired",
      "Run `relic login` again.",
    ]);
    expect(
      ui.splitMessage('Unknown command "sercets". Did you mean `relic secrets`? Run it.'),
    ).toEqual(['Unknown command "sercets"', "Did you mean `relic secrets`? Run it."]);
  });

  test("a period inside a sentence does not end it", () => {
    expect(ui.splitMessage("--to must be a version number, e.g. --to 3")).toEqual([
      "--to must be a version number, e.g. --to 3",
      "",
    ]);
    expect(ui.splitMessage("Use a pattern, e.g. Deploy keys. Then retry.")).toEqual([
      "Use a pattern, e.g. Deploy keys",
      "Then retry.",
    ]);
    expect(ui.splitMessage("Updated to 1.2.3. Restart your shell.")).toEqual([
      "Updated to 1.2.3",
      "Restart your shell.",
    ]);
    expect(ui.splitMessage('Removed "Mr. Smith" from Acme. They keep their own projects.')).toEqual(
      ['Removed "Mr. Smith" from Acme', "They keep their own projects."],
    );
    expect(ui.splitMessage("Config saved to .relic/config.json")).toEqual([
      "Config saved to .relic/config.json",
      "",
    ]);
  });

  test("a period in a quoted name at the end does not end the sentence", () => {
    for (const message of [
      'Linked this directory to "St. Mary Hospital"',
      'Moved "x" to "Acme Inc."',
      'Updated API_KEY in "U.S. East/St. Louis"',
    ]) {
      expect(ui.splitMessage(message)).toEqual([message, ""]);
    }
    expect(ui.splitMessage('"St. Mary" is now protected. Reads need a grant.')).toEqual([
      '"St. Mary" is now protected',
      "Reads need a grant.",
    ]);
  });

  test("lines after the first belong to the detail", () => {
    expect(ui.splitMessage("Push failed. Try again.\nvercel: 500")).toEqual([
      "Push failed",
      "Try again.\nvercel: 500",
    ]);
    expect(ui.splitMessage("Push failed\nvercel: 500")).toEqual(["Push failed", "vercel: 500"]);
  });
});

describe("statusLines", () => {
  test("is one line for each event in a log or a pipe, with the message as written", () => {
    const lines = ui.statusLines("fail", "The code expired. Run `relic login` again.", pipe);
    expect(lines.map(plain)).toEqual(["✖ The code expired. Run `relic login` again."]);
  });

  test("puts the first sentence beside the drawing and the rest under it in a terminal", () => {
    const lines = ui.statusLines("warn", "Could not clear your receipts. Logging out anyway.", tty);
    expect(lines.map(plain)).toEqual([
      `${DOT_BANG} Could not clear your receipts`,
      "    Logging out anyway.",
    ]);
  });

  test("drops the colors a caller put on the message", () => {
    const [line = ""] = ui.statusLines("ok", "\u001B[31mSaved\u001B[39m", tty);
    expect(plain(line)).toBe(`${DOT_TICK} Saved`);
    expect(line).not.toContain("\u001B[31m");
  });

  test("wraps to the terminal and keeps the text in one column", () => {
    const words = "A project key could not be unwrapped with the key on this device";
    const lines = ui
      .statusLines("fail", `${words}. Ask an owner to share the project again.`, {
        isTTY: true,
        columns: 40,
      })
      .map(plain);

    expect(lines).toEqual([
      `${DOT_CROSS} A project key could not be unwrapped`,
      "    with the key on this device",
      "    Ask an owner to share the project",
      "    again.",
    ]);
    for (const line of lines) expect(ui.width(line)).toBeLessThanOrEqual(40);
  });
});

describe("formatKv", () => {
  test("starts the values in one column and leaves out a row without a value", () => {
    const rows = ui.formatKv([
      ["Name", "Ada Lovelace"],
      ["Email", "ada@example.com"],
      ["Plan", undefined],
      ["Org", null],
    ]);
    expect(rows.map(plain)).toEqual(["Name   Ada Lovelace", "Email  ada@example.com"]);
  });

  test("is empty for no rows", () => {
    expect(ui.formatKv([])).toEqual([]);
  });
});

describe("formatTable", () => {
  test("aligns the columns under a header, two spaces apart", () => {
    const lines = ui.formatTable(
      [{ header: "NAME" }, { header: "SCOPE" }],
      [
        ["DATABASE_URL", "server"],
        ["API_KEY", "client"],
      ],
    );
    expect(lines.map(plain)).toEqual([
      "NAME          SCOPE",
      "DATABASE_URL  server",
      "API_KEY       client",
    ]);
  });

  test("aligns numbers to the right", () => {
    const lines = ui.formatTable(
      [{ header: "KEY" }, { header: "AGE", align: "right" }, { header: "STATUS" }],
      [
        ["A", "3d", "ok"],
        ["LONGER", "120d", "overdue"],
      ],
    );
    expect(lines.map(plain)).toEqual([
      "KEY      AGE  STATUS",
      "A         3d  ok",
      "LONGER  120d  overdue",
    ]);
  });

  test("ends no line in spaces", () => {
    const lines = ui.formatTable(
      [{ header: "NAME" }, { header: "FOLDER" }, { header: "COUNT", align: "right" }],
      [
        ["A", "", ""],
        ["B", "db", ""],
        ["C", "", "12"],
      ],
    );
    expect(lines.map(plain)).toEqual([
      "NAME  FOLDER  COUNT",
      "A",
      "B     db",
      "C                12",
    ]);
  });

  test("gives each cell to its column's style, padded, with the index of its row", () => {
    const lines = ui.formatTable(
      [{ header: "K", style: (cell, row) => `[${cell}|${row}]` }, { header: "V" }],
      [
        ["a", "1"],
        ["bb", "2"],
      ],
    );
    expect(lines.map(plain)).toEqual(["K   V", "[a |0]  1", "[bb|1]  2"]);
  });

  test("replaces control characters in a cell before it is measured", () => {
    const [, ...rows] = ui.formatTable(
      [{ header: "NAME", style: (cell) => `[${cell}]` }, { header: "ID" }],
      [
        ["a\x1b]52;c;ZXZpbA==\x07", "id_1"],
        ["Ada", "id_2\u202E\n"],
      ],
    );
    expect(rows).toEqual(["[a?]52;c;ZXZpbA==?]  id_1", "[Ada              ]  id_2??"]);
    expect(rows.join("")).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  test("keeps the joiners that Persian and emoji are written with", () => {
    expect(ui.toTerminalText("می\u200cخواهم 👨\u200d👩\u200d👧")).toBe(
      "می\u200cخواهم 👨\u200d👩\u200d👧",
    );
    expect(ui.toTerminalText("a\u200bb\u00adc\ufeffd")).toBe("a?b?c?d");
  });
});

describe("formatTree", () => {
  test("draws the children of one root on guides", () => {
    const lines = ui.formatTree({
      label: "api",
      children: [
        { label: "development", children: [{ label: "database/" }, { label: "cache/" }] },
        { label: "production", children: [{ label: "database/" }] },
      ],
    });
    expect(lines.map(plain)).toEqual([
      "api",
      "├─ development",
      "│  ├─ database/",
      "│  └─ cache/",
      "└─ production",
      "   └─ database/",
    ]);
  });

  test("is one line for a root without children", () => {
    expect(ui.formatTree({ label: "api" })).toEqual(["api"]);
  });
});

describe("mark", () => {
  test("is three rows of five cells with the text beside them", () => {
    expect(ui.mark().map(plain)).toEqual(["█▀▀▀█", "█ █ █", "▀ ▀▀▀"]);
    expect(ui.mark(["relic 1.2.3", "Secrets for the terminal"]).map(plain)).toEqual([
      "█▀▀▀█  relic 1.2.3",
      "█ █ █  Secrets for the terminal",
      "▀ ▀▀▀",
    ]);
  });
});

describe("createPrinter", () => {
  function capture(stream: ui.Stream) {
    const lines: string[] = [];
    return { lines, to: ui.createPrinter(stream, (line) => lines.push(line)) };
  }

  test("lays out a terminal's status lines, details and hints from the left edge", () => {
    const { lines, to } = capture({ isTTY: true, columns: 48 });
    to.fail("Not logged in. Run the login command first.");
    to.ok("Linked this directory to api");
    to.detail("Config saved to relic.toml in the root of this repository");
    to.blank();
    to.hint("8 secrets in production");

    expect(lines.map(plain)).toEqual([
      `${DOT_CROSS} Not logged in`,
      "    Run the login command first.",
      `${DOT_TICK} Linked this directory to api`,
      "    Config saved to relic.toml in the root of",
      "    this repository",
      "",
      "8 secrets in production",
    ]);
  });

  test("writes one line for each call into a log or a pipe", () => {
    const { lines, to } = capture(pipe);
    to.warn("Not logged in. Run the login command first.");
    to.detail(`${"A long line that would wrap in a terminal. ".repeat(4)}End.`);
    to.note("Cancelled");

    expect(lines.map(plain)).toEqual([
      "⚠ Not logged in. Run the login command first.",
      `  ${"A long line that would wrap in a terminal. ".repeat(4)}End.`,
      "ℹ Cancelled",
    ]);
  });

  test("prints blocks as lines", () => {
    const { lines, to } = capture(pipe);
    to.title("Members");
    to.kv([["Name", "Ada"]]);
    to.table([{ header: "NAME" }, { header: "SCOPE" }], [["API_KEY", "client"]]);
    to.tree({ label: "api", children: [{ label: "production" }] });
    to.line("as given");
    to.line();

    expect(lines.map(plain)).toEqual([
      "Members",
      "Name  Ada",
      "NAME     SCOPE",
      "API_KEY  client",
      "api",
      "└─ production",
      "as given",
      "",
    ]);
  });

  test("prints a table wider than the terminal whole, as in a pipe", () => {
    const columns = [{ header: "NAME" }, { header: "TOKEN" }, { header: "ID" }];
    const id = "k57".repeat(12);
    const rows = [["deploy-production", "rsk_1234567890...", id]];

    for (const stream of [{ isTTY: true, columns: 30 }, pipe]) {
      const { lines, to } = capture(stream);
      to.table(columns, rows);
      expect(lines.map(plain)).toEqual([
        "NAME               TOKEN              ID",
        `deploy-production  rsk_1234567890...  ${id}`,
      ]);
    }
  });
});

describe("out and err", () => {
  let log: ReturnType<typeof spyOn>;
  let error: ReturnType<typeof spyOn>;
  let stderr: ReturnType<typeof spyOn>;

  beforeEach(() => {
    // Not a terminal for ora, whatever the tests themselves run in.
    environment("xterm-256color", true);
    log = spyOn(console, "log").mockImplementation(() => {});
    error = spyOn(console, "error").mockImplementation(() => {});
    stderr = spyOn(process.stderr, "write").mockImplementation((() => true) as never);
  });

  afterEach(() => {
    log.mockRestore();
    error.mockRestore();
    stderr.mockRestore();
  });

  test("out prints results with console.log", () => {
    ui.out.ok("Telemetry is on");
    ui.out.detail("Turn it off any time");

    expect(log.mock.calls.map(([line]: unknown[]) => plain(String(line)))).toEqual([
      "✔ Telemetry is on",
      "  Turn it off any time",
    ]);
    expect(stderr).not.toHaveBeenCalled();
  });

  test("err writes to the stream, because Bun paints console.error red", () => {
    ui.err.fail("Not logged in. Run the login command first.");

    expect(stderr.mock.calls.map(([chunk]: unknown[]) => plain(String(chunk)))).toEqual([
      "✖ Not logged in. Run the login command first.\n",
    ]);
    expect(error).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe("color", () => {
  const script = `
    import * as ui from ${JSON.stringify(join(import.meta.dir, "ui.ts"))};
    const tty = { isTTY: true, columns: 80 };
    const message = "The code expired. Run \`relic login\` again.";
    console.log(JSON.stringify({
      cmdLine: ui.cmdLine("relic login"),
      primary: ui.primary("Run \`relic login\` again"),
      secondary: ui.secondary("Run \`relic login\` again"),
      terminal: ui.statusLines("fail", message, tty),
      pipe: ui.statusLines("ok", message, { isTTY: false }),
      glyphs: ["ok", "fail", "warn", "note"].map((kind) => ui.glyph(kind, tty)),
      kv: ui.formatKv([["Name", "Ada"]]),
      table: ui.formatTable([{ header: "NAME" }, { header: "SCOPE" }], [["API_KEY", "client"]]),
      tree: ui.formatTree({ label: "api", children: [{ label: "production" }] }),
      mark: ui.mark(["relic"])[0],
    }));
  `;

  function run(color: Record<string, string>) {
    const env: Record<string, string | undefined> = { ...process.env, TERM: "xterm-256color" };
    for (const name of ["CI", "NO_COLOR", "FORCE_COLOR"]) delete env[name];
    const result = Bun.spawnSync([process.execPath, "-e", script], {
      env: { ...env, ...color },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.stderr.toString()).toBe("");
    return JSON.parse(result.stdout.toString());
  }

  const bold = (text: string) => `\u001B[1m${text}\u001B[22m`;
  const dim = (text: string) => `\u001B[2m${text}\u001B[22m`;

  test("colors the drawing, dims what is secondary and makes a command bold", () => {
    expect(run({ FORCE_COLOR: "1" })).toEqual({
      cmdLine: bold("relic login"),
      primary: `Run ${bold("relic login")} again`,
      secondary: `${dim("Run ")}${bold("relic login")}${dim(" again")}`,
      terminal: [
        `\u001B[31m${DOT_CROSS}\u001B[39m The code expired`,
        `    ${dim("Run ")}${bold("relic login")}${dim(" again.")}`,
      ],
      pipe: ["\u001B[32m✔\u001B[39m The code expired. Run `relic login` again."],
      glyphs: [
        `\u001B[32m${DOT_TICK}\u001B[39m`,
        `\u001B[31m${DOT_CROSS}\u001B[39m`,
        `\u001B[33m${DOT_BANG}\u001B[39m`,
        dim(DOT_POINT),
      ],
      kv: [`${dim("Name")}  Ada`],
      table: [dim("NAME     SCOPE"), "API_KEY  client"],
      tree: ["api", `${dim("└─ ")}production`],
      mark: "\u001B[35m█▀▀▀█\u001B[39m  relic",
    });
  });

  test("prints no color codes with NO_COLOR, and keeps the backticks of a command", () => {
    expect(run({ NO_COLOR: "1" })).toEqual({
      cmdLine: "relic login",
      primary: "Run `relic login` again",
      secondary: "Run `relic login` again",
      terminal: [`${DOT_CROSS} The code expired`, "    Run `relic login` again."],
      pipe: ["✔ The code expired. Run `relic login` again."],
      glyphs: [DOT_TICK, DOT_CROSS, DOT_BANG, DOT_POINT],
      kv: ["Name  Ada"],
      table: ["NAME     SCOPE", "API_KEY  client"],
      tree: ["api", "└─ production"],
      mark: "█▀▀▀█  relic",
    });
  });
});
