/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, type ReactNode, useState } from "react";
import { type ThemeControls, ThemeControlsProvider } from "../../theme/context";
import { DialogPrompt } from "./DialogPrompt";
import { DialogSelect } from "./DialogSelect";
import { Field } from "./Field";
import { ThemeDialog } from "./ThemeDialog";

type Setup = Awaited<ReturnType<typeof testRender>>;
type Input = Setup["mockInput"];
let current: Setup | null = null;

const noop = () => {};

async function render(node: ReactNode, width = 80, height = 24) {
  let setup!: Setup;
  await act(async () => {
    setup = await testRender(node, { width, height });
  });
  current = setup;
  await setup.renderOnce();
  /** Everything sent in one call arrives before React renders again. */
  const send = async (keys: (input: Input) => unknown) => {
    await act(async () => {
      await keys(setup.mockInput);
    });
    await setup.renderOnce();
  };
  return { send, frame: () => setup.captureCharFrame() };
}

function letters(input: Input, text: string) {
  for (const character of text) input.pressKey(character);
}

afterEach(() => {
  const setup = current;
  current = null;
  if (setup) act(() => setup.renderer.destroy());
});

describe("Field", () => {
  test("sends the letters that came in the same chunk as enter", async () => {
    const sent: string[] = [];
    const view = await render(<Field width={30} onSubmit={(value) => sent.push(value)} />);
    await view.send((input) => {
      letters(input, "abc");
      input.pressEnter();
    });
    expect(sent).toEqual(["abc"]);
  });

  test("takes one enter per chunk where it can be submitted again", async () => {
    const sent: string[] = [];
    const view = await render(<Field width={30} resubmit onSubmit={(value) => sent.push(value)} />);
    await view.send((input) => {
      letters(input, "shop");
      input.pressEnter();
      input.pressEnter();
    });
    expect(sent).toEqual(["shop"]);

    // After a render it takes the next one, as a refused name is sent again once it is fixed.
    await view.send((input) => input.pressEnter());
    expect(sent).toEqual(["shop", "shop"]);
  });

  test("tells its owner the first value and then each change", async () => {
    const values: string[] = [];
    const view = await render(
      <Field width={30} initialValue="a" onChange={(value) => values.push(value)} />,
    );
    await view.send((input) => {
      letters(input, "b");
      input.pressArrow("left");
      input.pressBackspace();
    });
    expect(values).toEqual(["a", "ab", "b"]);
  });

  test("drops the control characters of a paste", async () => {
    const values: string[] = [];
    for (const masked of [false, true]) {
      const view = await render(
        <Field width={30} masked={masked} onChange={(value) => values.push(value)} />,
      );
      await view.send((input) => input.pasteBracketedText("abc\r\n"));
      await view.send((input) => input.pasteBracketedText("d\te\u0085f"));
      expect(values.at(-1)).toBe("abcdef");
      act(() => current?.renderer.destroy());
      current = null;
    }
  });

  test("draws a mark for what the terminal would act on and sends the value as it is", async () => {
    const sent: string[] = [];
    // The last one is stored in two parts and drawn as one mark.
    const value = "a\u001b]b\u202ec\u{e0041}d";
    const view = await render(
      <Field width={30} initialValue={value} onSubmit={(text) => sent.push(text)} />,
    );
    expect(view.frame()).toContain(" a?]b?c?d ");
    await view.send((input) => {
      input.pressArrow("left");
      letters(input, "X");
      input.pressEnter();
    });
    expect(view.frame()).toContain(" a?]b?c?Xd ");
    expect(sent).toEqual([`${value.slice(0, -1)}Xd`]);
  });

  test("keeps wide characters inside the field and the cursor in view", async () => {
    const view = await render(
      <box flexDirection="row">
        <Field width={14} initialValue="一二三四五六七八九十" />
        <text>|</text>
      </box>,
    );
    // 14 cells, less the padding and the cell of the cursor, hold five wide characters.
    // The renderer writes a wide character once and leaves its second cell out.
    const line = () => view.frame().split("\n")[0] ?? "";
    expect(line().replace(/ /g, "")).toBe("六七八九十|");
    expect(Bun.stringWidth(line().slice(0, line().indexOf("|")))).toBe(14);

    await view.send((input) => {
      for (let i = 0; i < 6; i += 1) input.pressArrow("left");
      letters(input, "X");
    });
    expect(line()).toContain("X五");
    expect(Bun.stringWidth(line().slice(0, line().indexOf("|")))).toBe(14);

    await view.send((input) => input.pressKey("a", { ctrl: true }));
    expect(line().replace(/ /g, "")).toBe("一二三四X五|");
  });

  test("moves over and deletes an emoji as one character", async () => {
    const values: string[] = [];
    const view = await render(
      <Field
        width={30}
        initialValue={"a👨\u200d👩\u200d👧b"}
        onChange={(text) => values.push(text)}
      />,
    );
    await view.send((input) => {
      input.pressArrow("left");
      input.pressArrow("left");
      letters(input, "X");
      input.pressArrow("right");
      input.pressBackspace();
    });
    expect(values.at(-1)).toBe("aXb");
  });
});

describe("DialogSelect", () => {
  const options = ["alpha", "beta", "gamma", "theme"].map((title) => ({ value: title, title }));

  test("runs the first match of the letters that came with enter", async () => {
    const picked: string[] = [];
    const view = await render(
      <DialogSelect
        title="Commands"
        options={options}
        onSelect={(option) => picked.push(option.value)}
        onClose={noop}
      />,
    );
    await view.send((input) => {
      letters(input, "theme");
      input.pressEnter();
    });
    expect(picked).toEqual(["theme"]);
  });

  for (const searchable of [true, false]) {
    test(`counts every arrow before enter, ${searchable ? "with" : "without"} a search`, async () => {
      const picked: string[] = [];
      const view = await render(
        <DialogSelect
          title="Commands"
          options={options}
          searchable={searchable}
          onSelect={(option) => picked.push(option.value)}
          onClose={noop}
        />,
      );
      await view.send((input) => {
        input.pressArrow("down");
        input.pressArrow("down");
        input.pressEnter();
      });
      expect(picked).toEqual(["gamma"]);
    });
  }

  test("moves in the matches of the letters before the arrow", async () => {
    const picked: string[] = [];
    const view = await render(
      <DialogSelect
        title="Commands"
        options={options}
        onSelect={(option) => picked.push(option.value)}
        onClose={noop}
      />,
    );
    // "beta" is the closest match of the two left, then "theme".
    await view.send((input) => {
      letters(input, "e");
      input.pressArrow("down");
      input.pressEnter();
    });
    expect(picked).toEqual(["theme"]);
  });
});

test("DialogPrompt checks the letters that came with enter and keeps its answer", async () => {
  const sent: string[] = [];
  const view = await render(
    <DialogPrompt
      title="Days"
      validate={(value) => (/^\d+$/.test(value) ? null : `Not a number: ${value}`)}
      onSubmit={(value) => sent.push(value)}
      onClose={noop}
    />,
  );
  await view.send((input) => {
    letters(input, "9x");
    input.pressEnter();
  });
  expect(sent).toEqual([]);
  expect(view.frame()).toContain("Not a number: 9x");

  await view.send((input) => {
    input.pressBackspace();
    letters(input, "0");
    input.pressEnter();
  });
  expect(sent).toEqual(["90"]);
  expect(view.frame()).not.toContain("Not a number");
});

describe("ThemeDialog", () => {
  /** The theme on the screen, as `ThemeRoot` keeps it. */
  function setUp() {
    const theme = { chosen: "a", previewed: null as string | null };
    let close = noop;
    const controls: ThemeControls = {
      themes: ["a", "b"].map((id) => ({ id, label: `Theme ${id}` })),
      current: "a",
      mode: "dark",
      preview: (id) => {
        theme.previewed = id;
      },
      choose: (id) => {
        theme.chosen = id;
        theme.previewed = null;
      },
    };
    function Page({ closes }: { closes: boolean }) {
      const [open, setOpen] = useState(true);
      close = () => setOpen(false);
      return (
        <ThemeControlsProvider value={controls}>
          {open && <ThemeDialog onClose={closes ? close : noop} />}
        </ThemeControlsProvider>
      );
    }
    return { theme, Page, close: () => close() };
  }

  test("ends the preview when it goes without enter or escape", async () => {
    const { theme, Page, close } = setUp();
    const view = await render(<Page closes />);
    await view.send((input) => input.pressArrow("down"));
    expect(theme).toEqual({ chosen: "a", previewed: "b" });
    await view.send(close);
    expect(view.frame()).not.toContain("Theme b");
    expect(theme).toEqual({ chosen: "a", previewed: null });
  });

  test("keeps the theme that enter chose", async () => {
    const { theme, Page } = setUp();
    const view = await render(<Page closes />);
    await view.send((input) => {
      input.pressArrow("down");
      input.pressEnter();
    });
    expect(view.frame()).not.toContain("Theme b");
    expect(theme).toEqual({ chosen: "b", previewed: null });
  });
});
