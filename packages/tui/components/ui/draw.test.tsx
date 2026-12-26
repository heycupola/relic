/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, type ReactNode, useEffect } from "react";
import { TaskProvider, useTaskQueue } from "../../hooks/useTaskQueue";
import type { Project } from "../../types/models";
import { projectRow } from "../home/projectRow";
import { itemRow } from "../project/rows";
import { Dialog, dialogLayout } from "./Dialog";
import { DialogConfirm, wrapText } from "./DialogConfirm";
import { ListHead, Row, ScrollList } from "./List";
import { breakText, cells } from "./segments";
import { Shell, ShellInfoProvider } from "./Shell";
import { Toast } from "./Toast";

const HOSTILE = "x\x07\x1b]52;c;ZXZpbA==\x07\x1b[31my\u202ez";
/** What is left of the first characters of `HOSTILE` once it is drawn. */
const DRAWN = "x??]52";
const UNSAFE = /(?!\u200c|\u200d|\n)[\p{Cc}\p{Cf}\u2028\u2029]/u;

type Setup = Awaited<ReturnType<typeof testRender>>;
let current: Setup | null = null;

async function frameOf(node: ReactNode, width = 80, height = 24): Promise<string> {
  let setup!: Setup;
  await act(async () => {
    setup = await testRender(node, { width, height });
  });
  current = setup;
  setup.renderer.setMaxListeners(64);
  await setup.renderOnce();
  return setup.captureCharFrame();
}

function close() {
  const setup = current;
  current = null;
  if (setup) act(() => setup.renderer.destroy());
}

afterEach(close);

const noop = () => {};

function expectSafe(frame: string, times = 1) {
  expect(UNSAFE.test(frame)).toBe(false);
  expect(frame.split(DRAWN).length - 1).toBe(times);
}

function Say({ text }: { text: string }) {
  const { showError } = useTaskQueue();
  useEffect(() => showError(text), [showError, text]);
  return null;
}

const toast = (text: string) => (
  <TaskProvider>
    <Say text={text} />
    <Toast />
  </TaskProvider>
);

describe("untrusted text", () => {
  test("reaches the frame raw when nothing cleans it, so the checks below can fail", async () => {
    expect(UNSAFE.test(await frameOf(<text>{HOSTILE}</text>))).toBe(true);
  });

  test("is safe at both sides of a row", async () => {
    expectSafe(
      await frameOf(<Row width={78} left={[{ text: HOSTILE }]} right={[{ text: HOSTILE }]} />),
      2,
    );
  });

  test("is safe in the head of a list", async () => {
    expectSafe(await frameOf(<ListHead width={78} label={HOSTILE} count={HOSTILE} />), 2);
  });

  test("is safe in the row of a project", async () => {
    const project = { name: HOSTILE, organizationName: HOSTILE, status: "shared" } as Project;
    expectSafe(
      await frameOf(
        <ScrollList
          items={[project]}
          selectedIndex={0}
          offset={0}
          width={78}
          height={1}
          row={projectRow}
          itemKey={() => "one"}
        />,
      ),
      2,
    );
  });

  test("is safe in the row of a secret", async () => {
    const secret = {
      type: "secret",
      id: "s1",
      name: HOSTILE,
      value: `${HOSTILE}\r\nnext`,
      secretType: HOSTILE as "string",
      secretScope: "shared",
    } as const;
    const row = itemRow(secret, { width: 118, keyWidth: 40, display: "shown" });
    expectSafe(await frameOf(<Row width={118} {...row} />, 120), 3);
  });

  test("is safe in the title of a dialog and beside it", async () => {
    const layout = dialogLayout({ width: 100, height: 24 }, { width: 90, rows: 1 });
    expectSafe(
      await frameOf(
        <Dialog title={HOSTILE} aside={HOSTILE} layout={layout}>
          <text>body</text>
        </Dialog>,
        100,
      ),
      2,
    );
  });

  test("is safe in the sentence of a question", async () => {
    expectSafe(
      await frameOf(
        <DialogConfirm
          title={`Delete "${HOSTILE}"?`}
          message={`${HOSTILE} is deleted.\nIts secrets are\tdeleted with it.`}
          action="delete"
          onConfirm={noop}
          onClose={noop}
        />,
      ),
      2,
    );
  });

  test("is safe in the toast", async () => {
    expectSafe(await frameOf(toast(`Couldn't rename ${HOSTILE}`)));
  });

  test("is safe in the header and the footer of a screen", async () => {
    expectSafe(
      await frameOf(
        <ShellInfoProvider info={{ email: HOSTILE, planName: HOSTILE, version: HOSTILE }}>
          <Shell
            breadcrumb={[HOSTILE, "production"]}
            badges={[{ text: HOSTILE, tone: "info" }]}
            notice={{ text: HOSTILE }}
          >
            <text>body</text>
          </Shell>
        </ShellInfoProvider>,
        160,
      ),
      6,
    );
  });
});

describe("ListHead", () => {
  test("cuts a long label and keeps the count and a gap before it", async () => {
    const [line = ""] = (
      await frameOf(<ListHead width={30} label={"production-".repeat(5)} count="4 folders" />)
    ).split("\n");
    expect(line.slice(0, 30)).toMatch(/^ production-\S+… {2}4 folders $/);
  });

  test("cuts a long label without a count at the edge", async () => {
    const [line = ""] = (
      await frameOf(<ListHead width={20} label={"production-".repeat(5)} />)
    ).split("\n");
    expect(line.trimEnd()).toBe(" production-produc…");
  });
});

describe("Row", () => {
  test("keeps 12 cells of the left side, whatever stands at the right", async () => {
    const [line = ""] = (
      await frameOf(
        <Row width={30} left={[{ text: "a".repeat(30) }]} right={[{ text: "b".repeat(30) }]} />,
      )
    ).split("\n");
    expect(line.slice(0, 30)).toBe(` ${"a".repeat(11)}…  ${"b".repeat(13)}… `);
  });

  test("gives a short left side its own width and the rest to the right", async () => {
    const [line = ""] = (
      await frameOf(<Row width={30} left={[{ text: "api" }]} right={[{ text: "b".repeat(30) }]} />)
    ).split("\n");
    expect(line.slice(0, 30)).toBe(` api  ${"b".repeat(22)}… `);
  });
});

describe("projectRow", () => {
  const project = (patch: Partial<Project>) =>
    ({
      name: "customer-portal-backend",
      organizationName: "Northwind Trading Company",
      status: "shared",
      ...patch,
    }) as Project;

  async function lineAt(width: number, patch: Partial<Project> = {}) {
    const frame = await frameOf(
      <ScrollList
        items={[project(patch)]}
        selectedIndex={-1}
        offset={0}
        width={width}
        height={1}
        row={projectRow}
        itemKey={() => "one"}
      />,
      width,
      3,
    );
    close();
    return frame.split("\n")[0]?.trim();
  }

  test("cuts the organization before the name", async () => {
    expect(await lineAt(40)).toBe("customer-portal-backend  Nort…  shared");
    expect(await lineAt(60)).toBe("customer-portal-backend   Northwind Trading Compa…  shared");
    expect(await lineAt(100)).toMatch(
      /^customer-portal-backend {30,}Northwind Trading Compa… {2}shared$/,
    );
  });

  test("gives a short name its own width and the rest to the organization", async () => {
    expect(await lineAt(40, { name: "api" })).toMatch(
      /^api {2,}Northwind Trading C\S*… {2}shared$/,
    );
  });

  test("drops the organization when fewer than 4 cells are left for it, and the label last", async () => {
    const right = (width: number) =>
      (projectRow(project({ status: "restricted" }), 0, width).right ?? [])
        .map((seg) => seg.text)
        .join("");
    // The padding, the whole name and its gap, 4 for the organization, a gap, the label.
    expect(right(2 + 25 + 4 + 2 + 10)).toBe("Nor…  restricted");
    expect(right(2 + 25 + 3 + 2 + 10)).toBe("restricted");
    // The name gives way to the label, down to 12 cells.
    expect(await lineAt(30, { status: "restricted" })).toBe("customer-portal…  restricted");
    expect(right(2 + 14 + 10)).toBe("restricted");
    expect(right(2 + 14 + 9)).toBe("");
  });
});

describe("dialogLayout", () => {
  const tall = { rows: 200 };

  test("a short terminal gives a tall dialog all but one row at each end", () => {
    const layout = dialogLayout({ width: 80, height: 24 }, tall);
    expect(layout.top).toBe(1);
    // Six rows of the dialog are its own: padding, title, hints and the rows between.
    expect(layout.top + 6 + layout.rows).toBe(24 - 1);
  });

  test("a tall terminal keeps the header and the footer of the page whole", () => {
    const layout = dialogLayout({ width: 110, height: 34 }, tall);
    expect(layout.top).toBe(3);
    expect(layout.top + 6 + layout.rows).toBe(34 - 3);
    // A dialog that fits hangs a quarter down, as before.
    expect(dialogLayout({ width: 110, height: 34 }, { rows: 4 }).top).toBe(8);
  });

  test("never loses more than a row of the body when the terminal grows by one", () => {
    let last = 0;
    for (let height = 12; height <= 60; height += 1) {
      const { rows } = dialogLayout({ width: 100, height }, tall);
      expect(rows).toBeGreaterThanOrEqual(last - 1);
      last = rows;
    }
  });
});

describe("wrapText", () => {
  test("breaks a word that is longer than the line", () => {
    expect(wrapText(`see ${"a".repeat(25)} now`, 10)).toEqual([
      "see",
      "a".repeat(10),
      "a".repeat(10),
      "aaaaa now",
    ]);
    // A wide character does not stand over the edge.
    expect(breakText("日本語", 5)).toEqual(["日本", "語"]);
    expect(breakText("日本", 1)).toEqual(["日", "本"]);
  });

  test("keeps the paragraphs and makes every line safe", () => {
    expect(wrapText("one\r\ntwo\u001b\n\nthree\tfour", 5)).toEqual([
      "one",
      "two?",
      "",
      "three",
      "four",
    ]);
  });
});

describe("Toast", () => {
  test("keeps a long word inside its box", async () => {
    const word = "w".repeat(120);
    const lines = (await frameOf(toast(word))).split("\n");
    const top = lines.find((line) => line.includes("╭")) ?? "";
    const left = top.indexOf("╭");
    const right = top.indexOf("╮");
    const rows = lines.filter((line) => line.includes("w"));
    expect(rows.length).toBeLessThanOrEqual(3);
    expect(rows.map((line) => line.replace(/[^w]/g, "")).join("")).toBe(word);
    for (const line of rows) {
      expect(line[left]).toBe("│");
      expect(line[right]).toBe("│");
      expect(cells(line.trimEnd())).toBe(right + 1);
    }
  });
});
