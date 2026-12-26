/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useKeyboard, useRenderer } from "@opentui/react";
import { testRender } from "@opentui/react/test-utils";
import { act, type ReactNode, useEffect } from "react";
import { useBulkImport } from "../../hooks/useBulkImport";
import { TaskProvider } from "../../hooks/useTaskQueue";
import type { Secret } from "../../types/models";
import { Toast } from "../ui/Toast";
import { ApproveMembersModal } from "./ApproveMembersModal";
import { BulkImportModal } from "./BulkImportModal";
import { CheckoutRedirectModal } from "./CheckoutRedirectModal";
import { ConfirmPaymentModal } from "./ConfirmPaymentModal";
import { fitLines, linkRows } from "./lines";
import { ManageCollaboratorsModal } from "./ManageCollaboratorsModal";
import { SecretHistoryView } from "./SecretHistoryModal";

const HOSTILE = "x\x07\x1b]52;c;ZXZpbA==\x07\x1b[31my\u202ez";
/** What is left of the first characters of `HOSTILE` once it is drawn. */
const DRAWN = "x??]52";
const UNSAFE = /(?!\u200c|\u200d|\n)[\p{Cc}\p{Cf}\u2028\u2029]/u;

type Setup = Awaited<ReturnType<typeof testRender>>;
let current: Setup | null = null;

async function render(node: ReactNode, width = 100, height = 30) {
  let setup!: Setup;
  await act(async () => {
    setup = await testRender(
      <TaskProvider>
        {node}
        <Toast />
      </TaskProvider>,
      { width, height },
    );
  });
  current = setup;
  setup.renderer.setMaxListeners(64);
  await setup.renderOnce();
  const step = async (fn: () => unknown) => {
    await act(async () => {
      await fn();
    });
    await setup.renderOnce();
  };
  const press = (key: string, modifiers?: { ctrl?: boolean }) =>
    step(() => setup.mockInput.pressKey(key, modifiers));
  return { ...setup, step, press, frame: () => setup.captureCharFrame() };
}

function close() {
  const setup = current;
  current = null;
  if (setup) act(() => setup.renderer.destroy());
}

afterEach(close);

const noop = () => {};

function expectSafe(frame: string, times: number) {
  expect(UNSAFE.test(frame)).toBe(false);
  expect(frame.split(DRAWN).length - 1).toBe(times);
}

describe("untrusted text in the dialogs", () => {
  test("is safe in the list of collaborators, their role and the questions", async () => {
    const view = await render(
      <ManageCollaboratorsModal
        visible
        projectName={HOSTILE}
        hasRoles
        collaborators={[
          { id: "1", email: HOSTILE, name: "", publicKey: null, role: HOSTILE as "viewer" },
          { id: "2", email: "a@example.com", name: HOSTILE, publicKey: null, role: "viewer" },
        ]}
        pendingEmail={HOSTILE.slice(0, 20)}
        onClose={noop}
      />,
    );
    expectSafe(view.frame(), 4);
    await view.press("d");
    expect(view.frame()).toContain("Revoke");
    expectSafe(view.frame(), 1);
    await view.press("n");
    await view.press("n");
    expect(view.frame()).toContain("They get access to");
    expectSafe(view.frame(), 1);
  });

  test("is safe in the question about waiting members", async () => {
    const view = await render(
      <ApproveMembersModal
        visible
        projectName={HOSTILE}
        members={[
          { userId: "1", email: HOSTILE, name: "" },
          { userId: "2", email: "a@example.com", name: HOSTILE },
        ]}
      />,
    );
    expectSafe(view.frame(), 3);
  });

  test("is safe in the history, with its values shown", async () => {
    const item = (version: number) => ({
      version,
      isCurrent: version === 2,
      label: version === 2 ? "current" : HOSTILE,
      changedAt: Date.now(),
      changedBy: HOSTILE,
      key: "API_KEY",
      encryptedValue: "",
    });
    const history = (error: string | null) => (
      <SecretHistoryView
        secretKey={HOSTILE}
        showValues
        isRestricted={false}
        retentionLimit={10}
        items={[item(2), item(1)]}
        values={new Map([[2, `${HOSTILE}\r\nnext`]])}
        isLoading={false}
        error={error}
        onRestore={async () => true}
        onClose={noop}
      />
    );
    const view = await render(history(null));
    // The title, two authors, the kind of change and the value.
    expectSafe(view.frame(), 5);
    await view.press("j");
    await view.press("r");
    expect(view.frame()).toContain("Restore");
    expectSafe(view.frame(), 1);
    close();

    expectSafe((await render(history(HOSTILE))).frame(), 2);
  });

  test("is safe in the payment question and in the link to the checkout", async () => {
    const payment = await render(
      <ConfirmPaymentModal
        visible
        type="collaborator"
        itemName={HOSTILE}
        message={HOSTILE}
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expectSafe(payment.frame(), 2);
    close();

    const checkout = await render(<CheckoutRedirectModal checkoutUrl={HOSTILE} onClose={noop} />);
    expectSafe(checkout.frame(), 1);
  });

  test("is safe in the lines of a short dialog", () => {
    expect(fitLines([HOSTILE], 1, 60).join("")).toStartWith(DRAWN);
    expect(UNSAFE.test(fitLines([HOSTILE], 1, 60).join(""))).toBe(false);
    expect(UNSAFE.test(fitLines([HOSTILE, HOSTILE], 1, 60).join(""))).toBe(false);
    expect(UNSAFE.test(linkRows(HOSTILE, 8, 2).join(""))).toBe(false);
  });
});

describe("CheckoutRedirectModal", () => {
  const link = (length: number) =>
    `https://checkout.example.com/pay/${"0123456789".repeat(200)}`.slice(0, length);
  /** The link as it stands in the frame: the rows between the caption and the hints. */
  const shown = (frame: string) => {
    const lines = frame.split("\n").map((line) => line.trim());
    const from = lines.findIndex((line) => line.startsWith("If the page did not open"));
    const to = lines.findIndex((line) => line.includes("enter open link"));
    return lines.slice(from + 1, to).join("");
  };

  test("shows the whole link where the terminal has the rows for it", async () => {
    for (const [length, width, height] of [
      [120, 80, 24],
      [700, 80, 24],
      // Too long for the usual width, so the dialog is wider.
      [900, 80, 24],
      [1500, 100, 40],
    ] as const) {
      const view = await render(
        <CheckoutRedirectModal checkoutUrl={link(length)} onClose={noop} />,
        width,
        height,
      );
      expect(shown(view.frame())).toBe(link(length));
      close();
    }
  });

  test("cuts a link that cannot fit and keeps its hints under it", async () => {
    const view = await render(
      <CheckoutRedirectModal checkoutUrl={link(2000)} onClose={noop} />,
      80,
      20,
    );
    const text = shown(view.frame());
    expect(text.endsWith("…")).toBe(true);
    expect(link(2000).startsWith(text.slice(0, -1))).toBe(true);
  });

  test("is as tall as the whole link needs from its first frame", async () => {
    const view = await render(<CheckoutRedirectModal checkoutUrl={link(500)} onClose={noop} />);
    const rows = view.frame().split("\n");
    const title = rows.findIndex((line) => line.includes("Upgrade to Pro"));
    const hint = rows.findIndex((line) => line.includes("enter open link"));
    expect(hint - title).toBe(2 + 3 + Math.ceil(500 / 56) + 1);
  });
});

describe("secrets the editor cannot draw", () => {
  let editor!: ReturnType<typeof useBulkImport>;
  let saved: Array<{ secretId?: string; key: string; value: string }> = [];
  let deleted: string[] = [];

  beforeEach(() => {
    saved = [];
    deleted = [];
  });

  function Editor({ values }: { values: Record<string, string> }) {
    const renderer = useRenderer();
    const secrets = Object.keys(values).map(
      (key) =>
        ({
          id: `id:${key}`,
          key,
          environmentId: "env1",
          encryptedValue: "",
          type: "string",
          scope: "shared",
        }) as unknown as Secret,
    );
    editor = useBulkImport({
      visible: true,
      location: { viewLevel: "environment", environmentId: "env1", folderId: null },
      allSecrets: secrets,
      renderer,
      onClose: noop,
      updateSecretBulk: async (args) => {
        saved = args.secrets;
      },
      deleteSecret: async (id) => {
        deleted.push(id);
      },
    });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- opens once on mount
    useEffect(() => {
      editor.open(secrets, new Map(secrets.map((s) => [s.id, values[s.key] ?? ""])));
    }, []);
    useKeyboard((key) => {
      if (editor.handleKey(key)) key.preventDefault();
    });
    return (
      <BulkImportModal
        visible
        editorRef={editor.editorRef}
        initialContent={editor.initialContent}
        content={editor.content}
        format={editor.format}
        validation={editor.validation}
        collisions={editor.collisions}
        hiddenCount={editor.hiddenCount}
        onContentChange={editor.syncContent}
      />
    );
  }

  test("are left out, counted, and neither changed nor deleted by a save", async () => {
    const view = await render(<Editor values={{ GOOD: "1", GONE: "2", BAD: "a\x1b[31mb" }} />);
    expect(UNSAFE.test(view.frame())).toBe(false);
    expect(editor.content).toBe("GOOD=1\nGONE=2");
    expect(view.frame()).toContain("1 secret with control characters is not shown here.");

    await view.press("a", { ctrl: true });
    await view.step(() => view.mockInput.typeText("GOOD=3"));
    await view.press("s", { ctrl: true });
    expect(saved.map(({ secretId, key, value }) => [secretId, key, value])).toEqual([
      ["id:GOOD", "GOOD", "3"],
    ]);
    // Only the secret whose line was removed is deleted.
    expect(deleted).toEqual(["id:GONE"]);
  });

  test("are left out when it is the key that cannot be drawn", async () => {
    const values = { "A\nB": "1", "C\x07": "2", "D\u202e": "3" };
    const view = await render(<Editor values={values} />);
    expect(editor.content).toBe("");
    expect(view.frame()).toContain("3 secrets with control characters are not shown here.");
  });

  test("raise the overwrite question when their key is typed", async () => {
    const view = await render(<Editor values={{ BAD: "a\x1b[31mb" }} />);
    await view.step(() => view.mockInput.typeText("BAD=1"));
    expect(view.frame()).toContain("Saving overwrites 1 secret");
    expect(view.frame()).not.toContain("control characters");
  });

  test("do not include a value with line breaks and tabs", async () => {
    const value = "one\n\ttwo\r\nthree";
    const view = await render(<Editor values={{ TEXT: value }} />);
    expect(editor.validation.secrets[0]?.value).toBe(value);
    expect(view.frame()).not.toContain("control characters");
  });

  test("do not come in when the text changes its format", async () => {
    const view = await render(<Editor values={{ CONFIG: '{"a":"\\u202e"}' }} />);
    expect(view.frame()).toContain("CONFIG=");
    await view.press("t", { ctrl: true });
    expect(editor.format).toBe("env");
    expect(UNSAFE.test(view.frame())).toBe(false);
    expect(view.frame()).toContain("control characters that the other");
  });
});
