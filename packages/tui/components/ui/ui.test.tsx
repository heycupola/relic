/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { testRender } from "@opentui/react/test-utils";
import { act, type ReactNode, useEffect } from "react";
import { TaskProvider, useTaskQueue } from "../../hooks/useTaskQueue";
import { ThemeControlsProvider, ThemeProvider } from "../../theme/context";
import { relic } from "../../theme/relic";
import { DOT_CROSS, DOT_FRAMES, DOT_TICK } from "../../utils/dots";
import { fuzzyFilter, fuzzyScore } from "../../utils/fuzzy";
import { Dialog, dialogLayout } from "./Dialog";
import { DialogConfirm, wrapText } from "./DialogConfirm";
import { DialogPrompt } from "./DialogPrompt";
import { DialogSelect, type SelectOption } from "./DialogSelect";
import { Field } from "./Field";
import { fitHints } from "./Hints";
import { ListHead, type RowContent, ScrollList, SkeletonRows } from "./List";
import { Logo } from "./Logo";
import { cells, clip, clipSegs, editable, printable } from "./segments";
import { MIN_HEIGHT, MIN_WIDTH, Shell, ShellInfoProvider } from "./Shell";
import { ThemeDialog } from "./ThemeDialog";
import { Toast, toastText } from "./Toast";

type Setup = Awaited<ReturnType<typeof testRender>>;
let current: Setup | null = null;

/** Long enough for the terminal to tell a lone escape from the start of a longer key. */
const ESCAPE_WAIT_MS = 60;

async function render(node: ReactNode, width = 80, height = 24) {
  let setup!: Setup;
  await act(async () => {
    setup = await testRender(node, { width, height });
  });
  current = setup;
  setup.renderer.setMaxListeners(64);
  await setup.renderOnce();

  /** One step and the frame after it, the way keys reach the app one at a time. */
  const step = async (fn: () => unknown) => {
    await act(async () => {
      await fn();
    });
    await setup.renderOnce();
  };
  const press = (key: string, modifiers?: { ctrl?: boolean; shift?: boolean }) =>
    step(() => setup.mockInput.pressKey(key, modifiers));
  const arrow = (direction: "up" | "down" | "left" | "right") =>
    step(() => setup.mockInput.pressArrow(direction));
  const enter = () => step(() => setup.mockInput.pressEnter());
  const escape = () =>
    step(async () => {
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, ESCAPE_WAIT_MS));
    });
  const type = async (text: string) => {
    for (const character of text) await press(character);
  };
  const frame = () => setup.captureCharFrame();
  const lines = () => frame().split("\n");
  const lineWith = (text: string) => lines().find((line) => line.includes(text)) ?? "";
  /** The background of the cell where `text` starts. */
  const backgroundOf = (text: string) => {
    for (const line of setup.captureSpans().lines) {
      const span = line.spans.find((candidate) => candidate.text.includes(text));
      if (span) return span.bg;
    }
    return null;
  };
  return {
    ...setup,
    step,
    press,
    arrow,
    enter,
    escape,
    type,
    frame,
    lines,
    lineWith,
    backgroundOf,
  };
}

afterEach(() => {
  const setup = current;
  current = null;
  if (setup) act(() => setup.renderer.destroy());
});

const noop = () => {};
const hex = (color: string) => RGBA.fromHex(color);

describe("segments", () => {
  test("cut text to its cells and mark the cut", () => {
    expect(clip("production", 20)).toBe("production");
    expect(clip("production", 6)).toBe("produ…");
    expect(clip("production", 0)).toBe("");
    // A wide character takes two cells.
    expect(clip("日本語のキー", 5)).toBe("日本…");
  });

  test("cut a row in the segment that crosses the edge", () => {
    const segs = [{ text: "DATABASE_URL   " }, { text: "postgres://shop", tone: "muted" as const }];
    expect(clipSegs(segs, 20)).toEqual([
      { text: "DATABASE_URL   " },
      { text: "post…", tone: "muted" },
    ]);
    expect(clipSegs(segs, 10)).toEqual([{ text: "DATABASE_…" }]);
  });
});

describe("printable", () => {
  const HOSTILE = "a\u0007\u001b]52;c;ZXZpbA==\u0007b\u001b[31mc\u009b31md\u202ee\u2028f";

  test("leaves ordinary text as it is", () => {
    for (const text of [
      "staging",
      "DATABASE_URL",
      "Ünïcödé 日本語 🚀",
      "",
      "می\u200cخواهم",
      "👨\u200d👩\u200d👧",
    ]) {
      expect(printable(text)).toBe(text);
    }
  });

  test("draws a mark for what a terminal would act on", () => {
    expect(printable(HOSTILE)).toBe("a??]52;c;ZXZpbA==?b?[31mc?31md?e?f");
    expect(printable("a\u200bb\u00adc\ufeffd\u{e0041}e\u007ff")).toBe("a?b?c?d?e?f");
    expect(printable("one\ntwo\r")).toBe("one?two?");
  });

  test("draws a tab as a space", () => {
    expect(printable("a\tb")).toBe("a b");
  });

  test("counts and cuts the text as it is drawn", () => {
    expect(cells("a\u001bb")).toBe(3);
    expect(clip("a\u001bb", 10)).toBe("a?b");
    expect(clip(HOSTILE, 6)).toBe("a??]5…");
    expect(clipSegs([{ text: "a\u001bb" }, { text: "ok", tone: "muted" }], 10)).toEqual([
      { text: "a?b" },
      { text: "ok", tone: "muted" },
    ]);
  });

  test("keeps the segment itself when there is nothing to change", () => {
    const seg = { text: "plain" };
    expect(clipSegs([seg], 10)[0]).toBe(seg);
  });

  test("tells which values the editor can hold", () => {
    expect(editable("line one\n\tline two\r\n")).toBe(true);
    expect(editable("می\u200cخواهم")).toBe(true);
    expect(editable("a\u001b[31mb")).toBe(false);
    expect(editable("a\u202eb")).toBe(false);
  });
});

describe("fuzzy", () => {
  test("matches letters in order and nothing else", () => {
    expect(fuzzyScore("prd", "production")).not.toBeNull();
    expect(fuzzyScore("dpr", "production")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  test("puts the start of a word and letters in a row first", () => {
    const names = ["billing-api", "api", "mobile-app", "data-pipeline"];
    expect(fuzzyFilter(names, "api", (name) => name)).toEqual([
      "api",
      "billing-api",
      "data-pipeline",
    ]);
    expect(fuzzyFilter(names, "  ", (name) => name)).toEqual(names);
  });
});

describe("fitHints", () => {
  const hints = [
    { key: "enter", label: "open" },
    { key: "n", label: "new" },
    { key: "u", label: "rename" },
    { key: "d", label: "archive" },
  ];
  const pinned = [{ key: "ctrl+p", label: "commands" }];

  test("keeps the first hints that fit and always the pinned one", () => {
    expect(fitHints(hints, 200, pinned).map((hint) => hint.key)).toEqual([
      "enter",
      "n",
      "u",
      "d",
      "ctrl+p",
    ]);
    expect(fitHints(hints, 40, pinned).map((hint) => hint.key)).toEqual(["enter", "n", "ctrl+p"]);
    expect(fitHints(hints, 10, pinned).map((hint) => hint.key)).toEqual(["ctrl+p"]);
  });
});

describe("Shell", () => {
  test("says where you are at the top and what you can do at the bottom", async () => {
    const view = await render(
      <ShellInfoProvider info={{ email: "sam@example.com", planName: "Pro", version: "1.2.3" }}>
        <Shell
          breadcrumb={["shop", "production"]}
          badges={[{ text: "shared", tone: "info" }]}
          notice={{ text: "2 members are waiting for access." }}
          hints={[{ key: "enter", label: "open" }]}
        >
          <text>body</text>
        </Shell>
      </ShellInfoProvider>,
    );
    const lines = view.lines();
    expect(lines[1]).toContain("relic / shop / production");
    expect(lines[1]?.trimEnd().endsWith("shared")).toBe(true);
    expect(lines[2]).toContain("2 members are waiting for access.");
    expect(lines[3]).toContain("body");
    const footer = lines[22] ?? "";
    expect(footer).toContain("enter open   ctrl+p commands");
    expect(footer.trimEnd().endsWith("sam@example.com · Pro · v1.2.3")).toBe(true);
  });

  test("keeps the row of the notice free, so the body never moves", async () => {
    const view = await render(
      <Shell breadcrumb={["shop"]}>
        <text>body</text>
      </Shell>,
    );
    expect(view.lines()[2]?.trim()).toBe("");
    expect(view.lines()[3]).toContain("body");
  });

  test("gives the account's room to the hints, and drops a hint before the way to the commands", async () => {
    const view = await render(
      <ShellInfoProvider info={{ email: "sam@example.com", planName: "Pro", version: "1.2.3" }}>
        <Shell
          hints={[
            { key: "enter", label: "open" },
            { key: "n", label: "new" },
            { key: "u", label: "rename" },
            { key: "d", label: "archive" },
          ]}
        >
          <text>body</text>
        </Shell>
      </ShellInfoProvider>,
      60,
      24,
    );
    const footer = view.lines()[22] ?? "";
    // Three hints come before the email and the version. The plan stays.
    expect(footer).toContain("enter open   n new   u rename   ctrl+p commands");
    expect(footer).not.toContain("archive");
    expect(footer).not.toContain("sam@example.com");
    expect(footer.trimEnd().endsWith("Pro")).toBe(true);
  });

  test("gives its edge rows to the content in a short terminal", async () => {
    const view = await render(
      <Shell breadcrumb={["shop"]}>
        <text>body</text>
      </Shell>,
      80,
      16,
    );
    expect(view.lines()[0]).toContain("relic / shop");
  });

  test("says what it needs when the terminal is too small", async () => {
    const view = await render(
      <Shell breadcrumb={["shop"]}>
        <text>body</text>
      </Shell>,
      MIN_WIDTH - 1,
      MIN_HEIGHT,
    );
    expect(view.frame()).toContain(`Relic needs ${MIN_WIDTH} columns and ${MIN_HEIGHT} rows.`);
    expect(view.frame()).not.toContain("body");
  });
});

describe("Logo", () => {
  test("draws the mark with the name beside it", async () => {
    const view = await render(<Logo />);
    expect(view.lines().slice(0, 3)).toEqual([
      expect.stringContaining("█▀▀▀█"),
      expect.stringContaining("█ █ █   relic"),
      expect.stringContaining("▀ ▀▀▀"),
    ]);
  });
});

const projects = Array.from({ length: 12 }, (_, index) => ({
  id: `p${index}`,
  name: `project-${index}`,
}));
const projectRow = (project: { name: string }): RowContent => ({
  left: [{ text: project.name }],
  right: project.name.endsWith("-3") ? [{ text: "shared", tone: "info" }] : [],
});

describe("List", () => {
  test("selects the whole row, in the brand color where the list has the focus", async () => {
    const view = await render(
      <ScrollList
        items={projects.slice(0, 4)}
        selectedIndex={1}
        offset={0}
        width={40}
        height={4}
        row={projectRow}
        itemKey={(project) => project.id}
      />,
    );
    expect(view.backgroundOf("project-1")).toEqual(hex(relic.dark.selection));
    // The row is filled to its right edge.
    const selected = view.captureSpans().lines[1]?.spans ?? [];
    expect(selected.reduce((sum, span) => sum + span.width, 0)).toBeGreaterThanOrEqual(40);
    expect(selected.slice(0, -1).every((span) => span.bg.equals(hex(relic.dark.selection)))).toBe(
      true,
    );
    expect(view.backgroundOf("project-0")).not.toEqual(hex(relic.dark.selection));
  });

  test("marks the selection quietly in a list without the focus", async () => {
    const view = await render(
      <ScrollList
        items={projects.slice(0, 4)}
        selectedIndex={1}
        offset={0}
        width={40}
        height={4}
        focused={false}
        row={projectRow}
        itemKey={(project) => project.id}
      />,
    );
    expect(view.backgroundOf("project-1")).toEqual(hex(relic.dark.element));
  });

  test("shows the rows from its offset and keeps what stands at the right whole", async () => {
    const view = await render(
      <ScrollList
        items={projects}
        selectedIndex={3}
        offset={2}
        width={24}
        height={4}
        row={projectRow}
        itemKey={(project) => project.id}
      />,
    );
    const lines = view.lines().slice(0, 4);
    expect(lines[0]).toContain("project-2");
    expect(lines[1]).toMatch(/project-3\s+shared/);
    expect(lines[3]).toContain("project-5");
    expect(view.frame()).not.toContain("project-6");
  });

  test("draws a thumb only when there are more rows than fit", async () => {
    const thumb = hex(relic.dark.border);
    const long = await render(
      <ScrollList
        items={projects}
        selectedIndex={0}
        offset={0}
        width={24}
        height={4}
        row={projectRow}
        itemKey={(project) => project.id}
      />,
    );
    const hasThumb = (view: Awaited<ReturnType<typeof render>>) =>
      view
        .captureSpans()
        .lines.slice(0, 4)
        .some((line) => line.spans.some((span) => span.width === 1 && span.bg.equals(thumb)));
    expect(hasThumb(long)).toBe(true);
    act(() => long.renderer.destroy());

    const short = await render(
      <ScrollList
        items={projects.slice(0, 4)}
        selectedIndex={0}
        offset={0}
        width={24}
        height={4}
        row={projectRow}
        itemKey={(project) => project.id}
      />,
    );
    expect(hasThumb(short)).toBe(false);
  });

  test("names the list, counts it, and stands in for it while it loads", async () => {
    const view = await render(
      <box flexDirection="column">
        <ListHead label="Projects" count="6" width={30} />
        <SkeletonRows rows={3} width={30} />
      </box>,
    );
    expect(view.lines()[0]?.slice(0, 30)).toMatch(/^ Projects\s+6 $/);
    expect(
      view
        .lines()
        .slice(1, 4)
        .every((line) => line.includes("━━━━")),
    ).toBe(true);
  });
});

describe("Field", () => {
  test("takes what is typed, also when keys come faster than the screen", async () => {
    const values: string[] = [];
    const view = await render(<Field width={30} onChange={(value) => values.push(value)} />);
    // All in one step: no render happens between these keys.
    await view.step(() => {
      for (const character of "staging") view.mockInput.pressKey(character);
    });
    expect(view.lines()[0]).toContain("staging");
    expect(values.at(-1)).toBe("staging");
  });

  test("moves the cursor, deletes, and sends the trimmed value once", async () => {
    const sent: string[] = [];
    const view = await render(<Field width={30} onSubmit={(value) => sent.push(value)} />);
    await view.type(" prod ");
    await view.arrow("left");
    await view.arrow("left");
    await view.type("x");
    await view.step(() => view.mockInput.pressBackspace());
    await view.enter();
    await view.enter();
    expect(sent).toEqual(["prod"]);
  });

  test("does not send an empty value unless it is asked to", async () => {
    const sent: string[] = [];
    const view = await render(<Field width={30} onSubmit={(value) => sent.push(value)} />);
    await view.enter();
    expect(sent).toEqual([]);
  });

  test("draws a dot for each character of a password", async () => {
    const view = await render(<Field width={30} masked placeholder="Password" />);
    expect(view.lines()[0]).toContain("Password");
    await view.type("hunter2");
    expect(view.lines()[0]).toContain("•••••••");
    expect(view.frame()).not.toContain("hunter2");
    expect(view.frame()).not.toContain("Password");
  });

  test("keeps the cursor in view in a value longer than the field", async () => {
    const view = await render(<Field width={12} maxLength={40} />);
    await view.type("abcdefghijklmnopqrstuvwxyz");
    expect(view.lines()[0]).toContain("xyz");
    expect(view.lines()[0]).not.toContain("abc");
  });

  test("leaves the keys alone without the focus and reports escape with it", async () => {
    let cancelled = 0;
    const view = await render(<Field width={30} focused={false} onCancel={() => cancelled++} />);
    await view.type("abc");
    await view.escape();
    expect(view.lines()[0]?.trim()).toBe("");
    expect(cancelled).toBe(0);
  });
});

describe("dialogLayout", () => {
  test("hangs a quarter down and moves up before the body is cut", () => {
    expect(dialogLayout({ width: 100, height: 40 }, { rows: 4 })).toEqual({
      width: 60,
      inner: 56,
      rows: 4,
      top: 10,
    });
    // 24 rows: chrome of 6, so 12 rows of body leave 5 above.
    expect(dialogLayout({ width: 100, height: 24 }, { rows: 12 })).toMatchObject({
      rows: 12,
      top: 5,
    });
    expect(dialogLayout({ width: 100, height: 24 }, { rows: 40 })).toMatchObject({
      rows: 16,
      top: 1,
    });
  });

  test("stays inside a narrow terminal", () => {
    expect(dialogLayout({ width: 50, height: 24 }, { rows: 2, width: 84 })).toMatchObject({
      width: 46,
      inner: 42,
    });
  });
});

describe("Dialog", () => {
  test("shades the page and says how to leave", async () => {
    const view = await render(
      <>
        <Shell breadcrumb={["shop"]}>
          <text>the page</text>
        </Shell>
        <Dialog
          title="Rotation policy"
          layout={dialogLayout({ width: 80, height: 24 }, { rows: 1 })}
          hints={[{ key: "enter", label: "save" }]}
        >
          <text>content</text>
        </Dialog>
      </>,
    );
    expect(view.lineWith("Rotation policy")).toMatch(/Rotation policy\s+esc/);
    expect(view.frame()).toContain("content");
    expect(view.frame()).toContain("enter save");
    expect(view.backgroundOf("content")).toEqual(hex(relic.dark.panel));
    // The page is still there, darker than it was.
    expect(view.frame()).toContain("relic / shop");
    const page = view.backgroundOf("relic");
    expect(page).not.toEqual(hex(relic.dark.background));
  });
});

const commands: SelectOption[] = [
  { value: "edit", title: "Edit secrets", aside: "e", group: "Secrets" },
  { value: "copy", title: "Copy value", aside: "y", group: "Secrets", disabled: true },
  { value: "history", title: "Secret history", aside: "t", group: "Secrets" },
  { value: "theme", title: "Switch theme", group: "Relic" },
  { value: "quit", title: "Quit", aside: "q", group: "Relic" },
];

describe("DialogSelect", () => {
  test("lists the options under their groups, with the key that does the same", async () => {
    const view = await render(
      <DialogSelect title="Commands" options={commands} onSelect={noop} onClose={noop} />,
    );
    const lines = view.lines().map((line) => line.trim());
    const at = (text: string) => lines.findIndex((line) => line.startsWith(text));
    expect(at("Secrets")).toBeGreaterThan(at("Search"));
    expect(at("Edit secrets")).toBe(at("Secrets") + 1);
    expect(at("Relic")).toBe(at("Secret history") + 2);
    expect(view.lineWith("Edit secrets")).toMatch(/Edit secrets\s+e/);
    expect(view.backgroundOf("Edit secrets")).toEqual(hex(relic.dark.selection));
  });

  test("moves over what cannot be chosen and picks with enter", async () => {
    const picked: string[] = [];
    const view = await render(
      <DialogSelect
        title="Commands"
        options={commands}
        onSelect={(option) => picked.push(option.value)}
        onClose={noop}
      />,
    );
    await view.arrow("down");
    expect(view.backgroundOf("Secret history")).toEqual(hex(relic.dark.selection));
    await view.arrow("up");
    await view.arrow("up");
    // Up from the first one goes around to the last.
    expect(view.backgroundOf("Quit")).toEqual(hex(relic.dark.selection));
    await view.enter();
    expect(picked).toEqual(["quit"]);
  });

  test("narrows to what is typed, best match first, without changing its size", async () => {
    const picked: string[] = [];
    const view = await render(
      <DialogSelect
        title="Commands"
        options={commands}
        onSelect={(option) => picked.push(option.value)}
        onClose={noop}
      />,
    );
    const hintRow = () => view.lines().findIndex((line) => line.includes("enter select"));
    const before = hintRow();
    await view.type("the");
    expect(view.frame()).toContain("Switch theme");
    expect(view.frame()).not.toContain("Edit secrets");
    // A filtered list is flat: the headings are gone.
    expect(view.lines().some((line) => line.trim() === "Secrets")).toBe(false);
    expect(hintRow()).toBe(before);
    await view.enter();
    expect(picked).toEqual(["theme"]);
  });

  test("says when nothing matches and closes with escape", async () => {
    let closed = 0;
    const view = await render(
      <DialogSelect title="Commands" options={commands} onSelect={noop} onClose={() => closed++} />,
    );
    await view.type("zzz");
    expect(view.frame()).toContain("No results");
    await view.escape();
    expect(closed).toBe(1);
  });

  test("reports the option under the highlight as it moves, and not on opening", async () => {
    const moved: string[] = [];
    const view = await render(
      <DialogSelect
        title="Theme"
        options={[
          { value: "relic", title: "Relic" },
          { value: "nord", title: "Nord" },
        ]}
        current="relic"
        onMove={(option) => moved.push(option.value)}
        onSelect={noop}
        onClose={noop}
      />,
    );
    expect(view.lineWith("Relic")).toContain("● Relic");
    expect(moved).toEqual([]);
    await view.arrow("down");
    expect(moved).toEqual(["nord"]);
  });

  test("takes j and k where there is no search", async () => {
    const picked: string[] = [];
    const view = await render(
      <DialogSelect
        title="Role"
        searchable={false}
        options={[
          { value: "editor", title: "Editor" },
          { value: "viewer", title: "Viewer" },
        ]}
        onSelect={(option) => picked.push(option.value)}
        onClose={noop}
      />,
    );
    expect(view.frame()).not.toContain("Search");
    await view.press("j");
    await view.enter();
    expect(picked).toEqual(["viewer"]);
  });
});

describe("ThemeDialog", () => {
  test("shows a theme as the highlight moves and puts the chosen one back on escape", async () => {
    const previews: (string | null)[] = [];
    const chosen: string[] = [];
    let closed = 0;
    const controls = {
      themes: [
        { id: "relic", label: "Relic" },
        { id: "nord", label: "Nord" },
      ],
      current: "relic",
      mode: "dark" as const,
      preview: (id: string | null) => previews.push(id),
      choose: (id: string) => chosen.push(id),
    };
    const view = await render(
      <ThemeControlsProvider value={controls}>
        <ThemeDialog onClose={() => closed++} />
      </ThemeControlsProvider>,
    );
    await view.arrow("down");
    expect(previews).toEqual(["nord"]);
    await view.escape();
    expect(previews).toEqual(["nord", null]);
    expect(chosen).toEqual([]);
    expect(closed).toBe(1);
  });

  test("chooses with enter", async () => {
    const chosen: string[] = [];
    const controls = {
      themes: [
        { id: "relic", label: "Relic" },
        { id: "nord", label: "Nord" },
      ],
      current: "relic",
      mode: "dark" as const,
      preview: noop,
      choose: (id: string) => chosen.push(id),
    };
    const view = await render(
      <ThemeControlsProvider value={controls}>
        <ThemeDialog onClose={noop} />
      </ThemeControlsProvider>,
    );
    await view.arrow("down");
    await view.enter();
    expect(chosen).toEqual(["nord"]);
  });
});

describe("DialogPrompt", () => {
  test("starts with the value it is given and sends the new one", async () => {
    const sent: string[] = [];
    const view = await render(
      <DialogPrompt
        title="Rename project"
        initialValue="shop"
        action="rename"
        onSubmit={(value) => sent.push(value)}
        onClose={noop}
      />,
    );
    expect(view.frame()).toContain("enter rename");
    await view.type("-v2");
    await view.enter();
    expect(sent).toEqual(["shop-v2"]);
  });

  test("says why a value is refused in a row that was kept free", async () => {
    const sent: string[] = [];
    const view = await render(
      <DialogPrompt
        title="Rotation policy"
        label="Days between rotations, or 0 to clear"
        validate={(value) => (/^\d+$/.test(value) ? null : "Type a number of days")}
        onSubmit={(value) => sent.push(value)}
        onClose={noop}
      />,
    );
    const hintRow = () => view.lines().findIndex((line) => line.includes("enter save"));
    const before = hintRow();
    await view.type("soon");
    await view.enter();
    expect(view.frame()).toContain("Type a number of days");
    expect(hintRow()).toBe(before);
    expect(sent).toEqual([]);
    // Typing again takes the reason away.
    await view.step(() => view.mockInput.pressBackspace());
    expect(view.frame()).not.toContain("Type a number of days");
  });

  test("shows the error of the last try and stops taking keys while it saves", async () => {
    const view = await render(
      <DialogPrompt
        title="New project"
        error="A project with this name already exists"
        busy
        onSubmit={noop}
        onClose={noop}
      />,
    );
    expect(view.frame()).toContain("A project with this name already exists");
    await view.type("abc");
    expect(view.frame()).not.toContain("abc");
  });

  test("hides a password until ctrl+v shows it", async () => {
    const view = await render(
      <DialogPrompt
        title="Enter your password"
        masked
        action="unlock"
        onSubmit={noop}
        onClose={noop}
      />,
    );
    await view.type("hunter2");
    expect(view.frame()).not.toContain("hunter2");
    expect(view.frame()).toContain("ctrl+v show");
    await view.press("v", { ctrl: true });
    expect(view.frame()).toContain("hunter2");
    expect(view.frame()).toContain("ctrl+v hide");
  });

  test("closes with escape", async () => {
    let closed = 0;
    const view = await render(
      <DialogPrompt title="New folder" onSubmit={noop} onClose={() => closed++} />,
    );
    await view.escape();
    expect(closed).toBe(1);
  });
});

describe("DialogConfirm", () => {
  const question = (onConfirm: () => void, onClose: () => void) => (
    <DialogConfirm
      title={'Delete "staging"?'}
      message="Its folders and secrets are deleted with it."
      action="delete"
      destructive
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );

  test("asks with the name and answers to y", async () => {
    let confirmed = 0;
    const view = await render(question(() => confirmed++, noop));
    expect(view.frame()).toContain('Delete "staging"?');
    expect(view.frame()).toContain("Its folders and secrets are deleted with it.");
    expect(view.frame()).toContain("y delete   n cancel");
    await view.press("y");
    expect(confirmed).toBe(1);
  });

  test("does not take enter for a yes", async () => {
    let confirmed = 0;
    let closed = 0;
    const view = await render(
      question(
        () => confirmed++,
        () => closed++,
      ),
    );
    await view.enter();
    expect(confirmed).toBe(0);
    await view.press("n");
    await view.escape();
    expect(closed).toBe(2);
    expect(confirmed).toBe(0);
  });

  test("wraps a sentence at spaces", () => {
    expect(wrapText("Its folders and secrets are deleted with it.", 20)).toEqual([
      "Its folders and",
      "secrets are deleted",
      "with it.",
    ]);
    expect(wrapText("one\ntwo", 20)).toEqual(["one", "two"]);
  });
});

describe("Toast", () => {
  function Run({ work, done }: { work: Promise<void>; done?: string }) {
    const { runTask, showSuccess } = useTaskQueue();
    useEffect(() => {
      void runTask("Encrypting the project key...", () => work).then(() => {
        if (done) showSuccess(done);
      });
    }, [runTask, showSuccess, work, done]);
    return null;
  }

  test("draws the dots while the work runs and lands them as a tick", async () => {
    let finish!: () => void;
    const work = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const view = await render(
      <TaskProvider>
        <Shell breadcrumb={["shop"]}>
          <text>body</text>
        </Shell>
        <Run work={work} done="Project key encrypted" />
        <Toast />
      </TaskProvider>,
    );
    const running = view.lineWith("Encrypting the project key");
    // The dots stand for the ellipsis.
    expect(running).not.toContain("...");
    expect(
      Object.values(DOT_FRAMES).some((frames) => frames.some((dots) => running.includes(dots))),
    ).toBe(true);
    // Over the page, at its right edge, in a full border.
    expect(running.trimEnd().endsWith("│")).toBe(true);
    expect(view.lines()[1]).toContain("╭");
    expect(view.frame()).toContain("body");

    await view.step(() => finish());
    await view.step(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(view.lineWith("Project key encrypted")).toContain(DOT_TICK);
  });

  test("draws a cross for what went wrong and takes no room when there is nothing to say", async () => {
    function Fail() {
      const { showError } = useTaskQueue();
      useEffect(() => showError("Couldn't access the clipboard"), [showError]);
      return null;
    }
    const idle = await render(
      <TaskProvider>
        <Shell breadcrumb={["shop"]}>
          <text>body</text>
        </Shell>
        <Toast />
      </TaskProvider>,
    );
    const before = idle.frame();
    expect(before).not.toContain("╭");
    act(() => idle.renderer.destroy());

    const view = await render(
      <TaskProvider>
        <Shell breadcrumb={["shop"]}>
          <text>body</text>
        </Shell>
        <Fail />
        <Toast />
      </TaskProvider>,
    );
    expect(view.lineWith("Couldn't access the clipboard")).toContain(DOT_CROSS);
    // The page under the toast is where it was.
    expect(view.lines()[10]).toBe(before.split("\n")[10]);
    expect(view.frame()).toContain("body");
  });

  test("wraps a long message and cuts it after three lines", async () => {
    function Fail() {
      const { showError } = useTaskQueue();
      useEffect(
        () =>
          showError(
            "This project is shared with you as read-only. Ask the owner to make changes. The owner can change your role under collaborators. This sentence does not fit any more and is cut off at the end.",
          ),
        [showError],
      );
      return null;
    }
    const view = await render(
      <TaskProvider>
        <Fail />
        <Toast />
      </TaskProvider>,
    );
    const box = view.lines().filter((line) => line.includes("│"));
    expect(box).toHaveLength(3);
    expect(box[2]).toContain("…");
  });

  test("takes the dots of the text away", () => {
    expect(toastText("Saving 3 secrets...")).toBe("Saving 3 secrets");
    expect(toastText("Saving 3 secrets…")).toBe("Saving 3 secrets");
    expect(toastText("Copied DATABASE_URL")).toBe("Copied DATABASE_URL");
  });
});

describe("themes", () => {
  test("a component takes its colors from the theme around it", async () => {
    const view = await render(
      <ThemeProvider theme={relic.light}>
        <ScrollList
          items={projects.slice(0, 2)}
          selectedIndex={0}
          offset={0}
          width={30}
          height={2}
          row={projectRow}
          itemKey={(project) => project.id}
        />
      </ThemeProvider>,
    );
    expect(view.backgroundOf("project-0")).toEqual(hex(relic.light.selection));
  });
});
