/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/react";
import { testRender } from "@opentui/react/test-utils";
import { act, type ReactNode, useEffect, useState } from "react";
import { useBulkImport } from "../../hooks/useBulkImport";
import { TaskProvider } from "../../hooks/useTaskQueue";
import { ThemeProvider } from "../../theme/context";
import { relic } from "../../theme/relic";
import type { Theme } from "../../theme/types";
import type { HistoryListItem } from "../../utils/history";
import { highlightContent } from "../../utils/ui";
import { ApproveMembersModal } from "./ApproveMembersModal";
import { BulkImportModal } from "./BulkImportModal";
import { CheckoutRedirectModal } from "./CheckoutRedirectModal";
import { ConfirmPaymentModal } from "./ConfirmPaymentModal";
import { entryLine } from "./entryLine";
import { fitLines, linkRows } from "./lines";
import { ManageCollaboratorsModal } from "./ManageCollaboratorsModal";
import { ProWelcomeModal } from "./ProWelcomeModal";
import type { AgentRun } from "../../utils/agentRuns";
import type { EntryReport } from "../../utils/policySuggestion";
import { AgentRunsView } from "./AgentRunsModal";
import { AgentPassesView } from "./AgentPassesView";
import type { AgentPass } from "../../utils/agentPasses";
import { PolicySuggestionView } from "./PolicySuggestionView";
import { SecretHistoryView } from "./SecretHistoryModal";
import { UsageView } from "./UsageModal";
import type { UsageRow } from "../../utils/usage";

type Setup = Awaited<ReturnType<typeof testRender>>;
let current: Setup | null = null;

/** Long enough for the terminal to tell a lone escape from the start of a longer key. */
const ESCAPE_WAIT_MS = 60;

async function render(node: ReactNode, width = 100, height = 30) {
  let setup!: Setup;
  // What the first render starts (an editor that loads its text) settles before a test reads it.
  await act(async () => {
    setup = await testRender(<TaskProvider>{node}</TaskProvider>, { width, height });
  });
  current = setup;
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
  const enter = () => step(() => setup.mockInput.pressEnter());
  const escape = () =>
    step(async () => {
      setup.mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, ESCAPE_WAIT_MS));
    });
  const type = async (text: string) => {
    for (const character of text) await press(character);
  };
  /** Ends this render before the test ends, to start another one. */
  const close = () => act(() => setup.renderer.destroy());
  return { ...setup, step, press, enter, escape, type, close };
}

afterEach(() => {
  const setup = current;
  current = null;
  if (setup) act(() => setup.renderer.destroy());
});

const noop = () => {};

describe("ConfirmPaymentModal", () => {
  test("prefers the backend message", async () => {
    const { captureCharFrame } = await render(
      <ConfirmPaymentModal
        visible={true}
        type="collaborator"
        itemName="dev@example.com"
        message="Adding this collaborator costs $1/month."
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Add collaborator");
    expect(frame).toContain("dev@example.com");
    expect(frame).toContain("Adding this collaborator costs $1/month.");
  });

  test("says the price once when the backend sends no message", async () => {
    const { captureCharFrame } = await render(
      <ConfirmPaymentModal
        visible={true}
        type="project"
        itemName="api"
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Create project");
    expect(frame).toContain("Adding another project costs $2/month.");
    expect(frame.split("$2/month").length).toBe(2);
  });

  test("enter confirms and esc cancels", async () => {
    const calls: string[] = [];
    const { enter, escape } = await render(
      <ConfirmPaymentModal
        visible={true}
        type="project"
        onConfirm={() => calls.push("confirm")}
        onCancel={() => calls.push("cancel")}
      />,
    );
    await enter();
    await escape();
    expect(calls).toEqual(["confirm", "cancel"]);
  });

  test("locks the keys while a payment is on its way", async () => {
    const calls: string[] = [];
    const { captureCharFrame, enter, escape } = await render(
      <ConfirmPaymentModal
        visible={true}
        type="project"
        isLoading={true}
        onConfirm={() => calls.push("confirm")}
        onCancel={() => calls.push("cancel")}
      />,
    );
    expect(captureCharFrame()).toContain("Processing payment");
    await enter();
    await escape();
    expect(calls).toEqual([]);
  });
});

describe("ManageCollaboratorsModal", () => {
  const viewer = {
    id: "s1",
    email: "a@example.com",
    name: "A",
    publicKey: null,
    role: "viewer",
  } as const;
  const admin = {
    id: "s2",
    email: "b@example.com",
    name: "B",
    publicKey: null,
    role: "admin",
  } as const;
  const limits = {
    hasPro: true,
    freeShareLimit: 3,
    purchasedSharesCount: 0,
    totalSharesCount: 1,
    unusedShares: 2,
  };

  test("says once what is included and what one more costs", async () => {
    const { captureCharFrame } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        shareLimits={limits}
        onClose={noop}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Collaborators");
    expect(frame).toContain("1 of 3 included, then $1/month each.");
    expect(frame).toContain("a@example.com  A");
    // Outside an organization everyone reads only, so no role is shown and none can be set.
    expect(frame).not.toContain("viewer");
    expect(frame).not.toContain("make editor");
  });

  test("leaves no hole under the title when the plan's limits are not known", async () => {
    const { captureCharFrame } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        shareLimits={null}
        onClose={noop}
      />,
    );
    const lines = captureCharFrame().split("\n");
    const title = lines.findIndex((line) => line.includes("Collaborators"));
    // The title, the row under it, then the list.
    expect(lines.findIndex((line) => line.includes("a@example.com"))).toBe(title + 2);
  });

  test("changes roles in an organization's project, except for its admins", async () => {
    const changes: string[] = [];
    const { captureCharFrame, press } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        hasRoles={true}
        collaborators={[viewer, admin]}
        onSetRole={(collaborator, role) => changes.push(`${collaborator.id}:${role}`)}
        onClose={noop}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toMatch(/a@example\.com {2}A +viewer/);
    expect(frame).toMatch(/b@example\.com {2}B +admin/);
    expect(frame).toContain("make editor");

    await press("e");
    await press("j");
    await press("e");
    expect(changes).toEqual(["s1:editor"]);

    // An admin of the organization cannot be revoked here either.
    await press("d");
    expect(captureCharFrame()).not.toContain("Revoke");
  });

  test("asks before it revokes, in place of the list", async () => {
    const calls: string[] = [];
    const { captureCharFrame, press, enter, escape } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer, { ...admin, role: "viewer" }]}
        onRevoke={(collaborator) => calls.push(`revoke:${collaborator.id}`)}
        onRevokeWithRotation={(collaborator) => calls.push(`rotate:${collaborator.id}`)}
        onClose={() => calls.push("close")}
      />,
    );

    await press("d");
    let frame = captureCharFrame();
    expect(frame).toContain("Revoke a@example.com?");
    expect(frame).toContain("y revoke and rotate key");
    expect(frame).toContain("s revoke only");
    // The question replaces the list: there is one dialog, and it shows one thing.
    expect(frame).not.toContain("b@example.com");
    expect(frame).not.toContain("Collaborators");

    // Enter does not answer, so a held key cannot revoke.
    await enter();
    expect(calls).toEqual([]);
    expect(captureCharFrame()).toContain("Revoke a@example.com?");

    await press("n");
    frame = captureCharFrame();
    expect(frame).toContain("Collaborators");
    expect(frame).toContain("b@example.com");

    await press("d");
    await escape();
    expect(captureCharFrame()).toContain("Collaborators");
    expect(calls).toEqual([]);

    await press("d");
    await press("y");
    await press("j");
    await press("d");
    await press("s");
    expect(calls).toEqual(["rotate:s1", "revoke:s2"]);
    expect(captureCharFrame()).toContain("Collaborators");
  });

  test("takes an email in place of the list and refuses what is not one", async () => {
    const added: string[] = [];
    let closed = 0;
    const { captureCharFrame, press, enter, escape, type } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        onAdd={(email) => added.push(email)}
        onClose={() => closed++}
      />,
    );

    await press("n");
    let frame = captureCharFrame();
    expect(frame).toContain("Add collaborator");
    expect(frame).toContain("They get access to api.");
    expect(frame).toContain("The project key is encrypted for them on");
    expect(frame).toContain("this device.");
    expect(frame).not.toContain("a@example.com");

    await enter();
    expect(captureCharFrame()).toContain("An email is required.");

    // Letters that are keys of the list are text here.
    await type("dne");
    await enter();
    frame = captureCharFrame();
    expect(frame).toContain("This is not a valid email.");
    expect(added).toEqual([]);

    await type("w@example.com");
    expect(captureCharFrame()).not.toContain("This is not a valid email.");
    await enter();
    expect(added).toEqual(["dnew@example.com"]);
    expect(captureCharFrame()).toContain("a@example.com");

    await press("n");
    await escape();
    expect(captureCharFrame()).toContain("Collaborators");
    expect(closed).toBe(0);

    await escape();
    expect(closed).toBe(1);
  });

  test("shows who is being added", async () => {
    const { captureCharFrame } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        pendingEmail="new@example.com"
        onClose={noop}
      />,
    );
    expect(captureCharFrame()).toMatch(/new@example\.com +adding/);
  });

  test("steps aside while another dialog is open", async () => {
    let closed = 0;
    const added: string[] = [];
    const { captureCharFrame, press, escape } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        inputDisabled={true}
        onAdd={(email) => added.push(email)}
        onClose={() => closed++}
      />,
    );
    expect(captureCharFrame()).not.toContain("Collaborators");
    await press("n");
    expect(captureCharFrame()).not.toContain("Add collaborator");
    await escape();
    expect(closed).toBe(0);
  });

  test("scrolls a long list and keeps the highlighted person in view", async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      ...viewer,
      id: `s${index}`,
      email: `person${index}@example.com`,
    }));
    const { captureCharFrame, press } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={many}
        shareLimits={limits}
        onClose={noop}
      />,
    );
    let frame = captureCharFrame();
    expect(frame).toContain("person0@example.com");
    expect(frame).toContain("person7@example.com");
    expect(frame).not.toContain("person8@example.com");

    for (let step = 0; step < 9; step++) await press("j");
    frame = captureCharFrame();
    expect(frame).toContain("person9@example.com");
    expect(frame).not.toContain("person0@example.com");

    // Up from the first person goes to the last one.
    for (let step = 0; step < 10; step++) await press("k");
    expect(captureCharFrame()).toContain("person11@example.com");
  });

  test("keeps the answers readable in the smallest terminal", async () => {
    const { captureCharFrame, press } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[viewer]}
        onClose={noop}
      />,
      40,
      10,
    );
    expect(captureCharFrame()).toContain("a@example.com");
    await press("d");
    const lines = captureCharFrame()
      .split("\n")
      .map((line) => line.trim());
    // There is no room to say what the step does, and nothing is drawn over the answers.
    expect(lines.some((line) => /^Revoke a@example\.com\? +esc$/.test(line))).toBe(true);
    expect(lines).toContain("y revoke and rotate key");
    expect(lines).toContain("s revoke only   n cancel");
  });

  test("says that an empty list is empty and what the plan needs", async () => {
    const { captureCharFrame } = await render(
      <ManageCollaboratorsModal
        visible={true}
        projectName="api"
        collaborators={[]}
        shareLimits={{ ...limits, hasPro: false }}
        onClose={noop}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("No collaborators yet.");
    expect(frame).toContain("Collaborators need the Pro plan.");
  });
});

describe("ApproveMembersModal", () => {
  test("names everyone who gets the key and says what approving does", async () => {
    const { captureCharFrame } = await render(
      <ApproveMembersModal
        visible={true}
        projectName="api"
        members={[{ userId: "u1", email: "new@example.com", name: "New Person" }]}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Give 1 member access to api?");
    expect(frame).toContain("new@example.com  New Person");
    expect(frame).toContain("The project key is encrypted for each of them on this");
    expect(frame).toContain("device. After that they can decrypt its secrets.");
    expect(frame).toContain("y give access");
    expect(frame).toContain("n not now");
  });

  test("says how many more there are when not all fit", async () => {
    const members = Array.from({ length: 11 }, (_, index) => ({
      userId: `u${index}`,
      email: `member${index}@example.com`,
      name: `Member ${index}`,
    }));
    const { captureCharFrame } = await render(
      <ApproveMembersModal visible={true} projectName="api" members={members} />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Give 11 members access to api?");
    expect(frame).toContain("member7@example.com");
    expect(frame).not.toContain("member8@example.com");
    expect(frame).toContain("and 3 more");
  });

  test("draws nothing while it is closed", async () => {
    const { captureCharFrame } = await render(
      <ApproveMembersModal visible={false} projectName="api" members={[]} />,
    );
    expect(captureCharFrame().trim()).toBe("");
  });
});

describe("SecretHistoryView", () => {
  const HOUR = 3_600_000;
  const items: HistoryListItem[] = [
    {
      version: 3,
      isCurrent: true,
      label: "current",
      changedAt: Date.now() - HOUR,
      changedBy: "can@example.com",
      key: "API_KEY",
      encryptedValue: "c3",
    },
    {
      version: 2,
      isCurrent: false,
      label: "updated",
      changedAt: Date.now() - 30 * HOUR,
      changedBy: "ada@example.com",
      key: "API_KEY",
      encryptedValue: "c2",
    },
    {
      version: 1,
      isCurrent: false,
      label: "restored",
      changedAt: Date.now() - 80 * HOUR,
      changedBy: "ada@example.com",
      key: "API_KEY",
      encryptedValue: "c1",
    },
  ];
  const values = new Map([
    [3, "sk-third"],
    [2, "sk-second\nline"],
  ]);

  function view(props: Partial<Parameters<typeof SecretHistoryView>[0]> = {}) {
    return (
      <SecretHistoryView
        secretKey="API_KEY"
        showValues={false}
        isRestricted={false}
        retentionLimit={10}
        items={items}
        values={values}
        isLoading={false}
        error={null}
        onRestore={async () => true}
        onClose={noop}
        {...props}
      />
    );
  }

  test("lists the versions newest first and keeps their values masked", async () => {
    const { captureCharFrame } = await render(view());
    const frame = captureCharFrame();
    expect(frame).toContain("History of API_KEY");
    expect(frame).toContain("The last 10 versions are kept.");
    expect(frame).toMatch(/Version +Change +When +By +Value/);
    expect(frame).toMatch(/v3 +current +1h ago +can@example\.com +••••••••/);
    expect(frame).toMatch(/v2 +updated +1d ago +ada@example\.com +••••••••/);
    expect(frame.indexOf("v3")).toBeLessThan(frame.indexOf("v2"));
    expect(frame.indexOf("v2")).toBeLessThan(frame.indexOf("v1"));
    expect(frame).not.toContain("sk-");
  });

  test("shows the values when the page behind shows values", async () => {
    const { captureCharFrame } = await render(view({ showValues: true }));
    const frame = captureCharFrame();
    expect(frame).toContain("sk-third");
    // A value with a line break stays on its row.
    expect(frame).toContain("sk-second line");
    // The third version could not be decrypted.
    expect(frame).toMatch(/v1 +restored .* unreadable/);
  });

  test("asks before it restores, in place of the list", async () => {
    const restored: number[] = [];
    const { captureCharFrame, press, enter, escape } = await render(
      view({
        onRestore: async (version) => {
          restored.push(version);
          return true;
        },
      }),
    );

    await press("j");
    await press("r");
    let frame = captureCharFrame();
    expect(frame).toContain("Restore API_KEY to v2?");
    expect(frame).toContain("The value it replaces stays in the history.");
    expect(frame).toContain("y restore");
    expect(frame).toContain("n keep current");
    expect(frame).not.toContain("ada@example.com");

    await press("n");
    frame = captureCharFrame();
    expect(frame).toContain("History of API_KEY");
    expect(frame).toContain("ada@example.com");
    expect(restored).toEqual([]);

    await enter();
    await escape();
    expect(captureCharFrame()).toContain("History of API_KEY");
    expect(restored).toEqual([]);

    await enter();
    await press("y");
    expect(restored).toEqual([2]);
    expect(captureCharFrame()).toContain("History of API_KEY");
  });

  test("restores neither the current version nor anything in a read-only project", async () => {
    const restored: number[] = [];
    const onRestore = async (version: number) => {
      restored.push(version);
      return true;
    };
    const current = await render(view({ onRestore }));
    await current.press("r");
    expect(current.captureCharFrame()).not.toContain("Restore API_KEY");
    current.close();

    const readOnly = await render(view({ onRestore, isRestricted: true }));
    expect(readOnly.captureCharFrame()).toContain("read-only");
    await readOnly.press("j");
    await readOnly.press("r");
    await readOnly.press("y");
    expect(readOnly.captureCharFrame()).not.toContain("Restore API_KEY");
    expect(restored).toEqual([]);
  });

  test("closes on esc and on h", async () => {
    let closed = 0;
    const { press, escape } = await render(view({ onClose: () => closed++ }));
    await press("h");
    await escape();
    expect(closed).toBe(2);
  });

  test("keeps its shape while the history loads and says when there is none", async () => {
    const loading = await render(view({ items: [], isLoading: true, retentionLimit: null }));
    const frame = loading.captureCharFrame();
    expect(frame).toMatch(/Version +Change +When +By +Value/);
    expect(frame).toContain("━━━━");
    const height = frame.split("\n").filter((line) => line.trim() !== "").length;
    loading.close();

    const empty = await render(view({ items: items.slice(0, 1) }));
    const emptyFrame = empty.captureCharFrame();
    expect(emptyFrame).toContain("No earlier versions yet. History starts with the next change.");
    empty.close();

    const failed = await render(view({ items: [], error: "Not allowed" }));
    expect(failed.captureCharFrame()).toContain("Not allowed");
    failed.close();

    // The first and the last row of the dialog are where they were while it loaded.
    const loaded = await render(view());
    const loadedLines = loaded.captureCharFrame().split("\n");
    const loadingLines = frame.split("\n");
    const titleRow = (lines: string[]) => lines.findIndex((line) => line.includes("History of"));
    const hintRow = (lines: string[]) => lines.findIndex((line) => line.includes("r restore"));
    expect(titleRow(loadedLines)).toBe(titleRow(loadingLines));
    expect(hintRow(loadedLines)).toBe(hintRow(loadingLines));
    expect(height).toBeGreaterThan(3);
  });
});

describe("BulkImportModal", () => {
  let editor: ReturnType<typeof useBulkImport> | null = null;
  let saves = 0;
  let deletes = 0;

  function Editor({ values, elsewhere }: { values: Map<string, string>; elsewhere: string[] }) {
    const renderer = useRenderer();
    const secret = (key: string) => ({
      id: key,
      key,
      environmentId: "env1",
      encryptedValue: "",
      type: "string" as const,
      scope: "shared" as const,
    });
    const opened = [...values.keys()].map(secret);
    const bulkImport = useBulkImport({
      visible: true,
      location: { viewLevel: "environment", environmentId: "env1", folderId: null },
      // Secrets someone else added after this view loaded are in the project, not in the editor.
      allSecrets: [...opened, ...elsewhere.map(secret)] as never,
      renderer,
      onClose: noop,
      updateSecretBulk: async () => {
        saves += 1;
      },
      deleteSecret: async () => {
        deletes += 1;
      },
    });
    editor = bulkImport;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- opens once on mount
    useEffect(() => {
      bulkImport.open(opened as never, new Map(values));
    }, []);
    useKeyboard((key) => {
      if (bulkImport.handleKey(key)) key.preventDefault();
    });
    return (
      <BulkImportModal
        visible={true}
        editorRef={bulkImport.editorRef}
        initialContent={bulkImport.initialContent}
        content={bulkImport.content}
        format={bulkImport.format}
        validation={bulkImport.validation}
        collisions={bulkImport.collisions}
        onContentChange={bulkImport.syncContent}
      />
    );
  }

  async function renderEditor(
    values: Record<string, string>,
    options: { theme?: Theme; elsewhere?: string[] } = {},
  ) {
    const setup = await render(
      <ThemeProvider theme={options.theme ?? relic.dark}>
        <Editor values={new Map(Object.entries(values))} elsewhere={options.elsewhere ?? []} />
      </ThemeProvider>,
      100,
      40,
    );
    await setup.renderOnce();
    /** Replaces the whole text, line by line. */
    const retype = async (lines: string[]) => {
      await setup.press("a", { ctrl: true });
      for (const [index, line] of lines.entries()) {
        if (index > 0) await setup.enter();
        await setup.step(() => setup.mockInput.typeText(line));
      }
    };
    return { ...setup, retype };
  }

  test("opens a place without secrets empty and says what goes in", async () => {
    saves = 0;
    const { captureCharFrame, press } = await renderEditor({});
    const frame = captureCharFrame();
    expect(frame).toContain("Paste a .env file, or type KEY=value");
    // No count yet, and no example line that a save would store as a secret.
    expect(frame).not.toContain(".env ·");
    expect(frame).not.toContain("API_KEY");
    expect(editor?.content).toBe("");
    // Nothing is saved from an empty editor, and it has no other form to switch to.
    await press("s", { ctrl: true });
    await press("t", { ctrl: true });
    expect(saves).toBe(0);
    expect(editor?.format).toBe("env");
  });

  test("shows multi-line JSON values with real line breaks", async () => {
    const config = JSON.stringify({ host: "db", port: 5432 }, null, 2);
    const { captureCharFrame } = await renderEditor({ CONFIG: config });
    const frame = captureCharFrame();
    expect(frame).toContain("Edit secrets");
    expect(frame).toContain("CONFIG='{");
    expect(frame).toContain('"host": "db",');
    expect(frame).toContain(".env · 1 secret");
    expect(frame).toContain("A line you remove deletes its secret.");
  });

  test("colors keys and continuation lines of a multi-line value from the theme", async () => {
    const theme: Theme = {
      ...relic.dark,
      syntax: { ...relic.dark.syntax, key: "#ff0000", value: "#00ff00" },
    };
    const { captureSpans } = await renderEditor({ CONFIG: '{\n  "a": 1\n}' }, { theme });
    const spans = captureSpans().lines.flatMap((line) => line.spans);
    const colorOf = (text: string) => spans.find((s) => s.text.includes(text))?.fg;
    expect(colorOf("CONFIG")).toEqual(RGBA.fromHex("#ff0000"));
    expect(colorOf('"a": 1')).toEqual(RGBA.fromHex("#00ff00"));
  });

  test("supports select-all, typing over the selection, and undo", async () => {
    const { mockInput, step, press } = await renderEditor({ A: "1" });
    await press("a", { ctrl: true });
    await step(() => mockInput.typeText("B=2"));
    expect(editor?.content).toBe("B=2");
    await press("z", { ctrl: true });
    expect(editor?.content).not.toBe("B=2");
  });

  test("shows nested JSON in JSON mode and keeps the stored text when saving", async () => {
    const config = '{"host":"db"}';
    const { press, captureCharFrame } = await renderEditor({ CONFIG: config });
    await press("t", { ctrl: true });
    expect(editor?.format).toBe("json");
    const frame = captureCharFrame();
    expect(frame).toContain('"host": "db"');
    expect(frame).toContain("JSON · 1 secret");
    expect(frame).toContain("ctrl+t as .env");
    expect(editor?.validation.secrets[0]?.value).toBe(config);
  });

  test("names the line a problem is on, in the row kept for it", async () => {
    const { captureCharFrame, retype } = await renderEditor({ A: "1" });
    const before = captureCharFrame().split("\n");
    await retype(["A=1", "# a note", "B=2", "A=3"]);
    const after = captureCharFrame().split("\n");
    expect(after.join("\n")).toContain("Line 4: Duplicate key: A");
    // The count goes while the text cannot be saved, and nothing under the editor moves.
    expect(before.join("\n")).toContain(".env · 1 secret");
    expect(after.join("\n")).not.toContain(".env ·");
    const row = (lines: string[], text: string) => lines.findIndex((l) => l.includes(text));
    expect(row(after, "ctrl+s save")).toBe(row(before, "ctrl+s save"));
    expect(row(after, "A line you remove")).toBe(row(before, "A line you remove"));
  });

  test("warns before it overwrites a secret that was added elsewhere", async () => {
    const { captureCharFrame, retype } = await renderEditor({ A: "1" }, { elsewhere: ["NEW"] });
    expect(captureCharFrame()).not.toContain("Saving overwrites");
    await retype(["A=1", "NEW=2"]);
    expect(captureCharFrame()).toContain("Saving overwrites 1 secret that was added elsewhere.");
  });

  const PEM_BODY = [
    "SYNTHETICbodyLineOne0123456789abcdef",
    "SYNTHETICbodyLineTwo0123456789abcde=",
    "SYNTHETICtail==",
  ];
  const PEM_BLOCK = ["-----BEGIN SYNTHETIC-----", ...PEM_BODY, "-----END SYNTHETIC-----"];

  test.each([
    ["after its name", ["A=1", "", `CERT=${PEM_BLOCK[0]}`, ...PEM_BLOCK.slice(1)], 3],
    ["without its END line", ["A=1", `CERT=${PEM_BLOCK[0]}`, ...PEM_BODY], 2],
    ["with a secret below it", ["A=1", `CERT=${PEM_BLOCK[0]}`, ...PEM_BODY, "B=2"], 2],
  ])("saves no piece of an unquoted key block %s", async (_, lines, line) => {
    saves = 0;
    deletes = 0;
    const { captureCharFrame, mockInput, press, step } = await renderEditor({ A: "1", OLD: "2" });
    await press("a", { ctrl: true });
    await step(() => mockInput.pasteBracketedText(lines.join("\n")));
    expect(editor?.content).toBe(lines.join("\n"));
    expect(captureCharFrame()).toContain(`Line ${line}: A value that spans lines needs quotes`);
    expect(editor?.validation.valid).toBe(false);
    const names = editor?.validation.secrets.map((s) => s.key);
    expect(names).toEqual(lines.includes("B=2") ? ["A", "B"] : ["A"]);
    await press("s", { ctrl: true });
    expect(saves).toBe(0);
    expect(deletes).toBe(0);
  });

  test("saves no piece of a key block that has no name", async () => {
    saves = 0;
    const { captureCharFrame, mockInput, press, step } = await renderEditor({});
    await step(() => mockInput.pasteBracketedText(PEM_BLOCK.join("\n")));
    expect(captureCharFrame()).toContain("Line 1: Expected KEY=value");
    expect(editor?.validation.secrets).toEqual([]);
    await press("s", { ctrl: true });
    expect(saves).toBe(0);
  });

  test.each([
    ["FOO", "Line 4: Expected KEY=value"],
    ["FOO=", "Line 4: Value cannot be empty"],
    ["my-key=1", "Line 4: Invalid key: must contain only"],
  ])("names the line of %s, counted from the empty lines at the start", async (line, problem) => {
    saves = 0;
    const { captureCharFrame, press, retype } = await renderEditor({});
    await retype(["", "", "A=1", line]);
    expect(captureCharFrame()).toContain(problem);
    await press("s", { ctrl: true });
    expect(saves).toBe(0);
  });

  test("keeps the secrets below a quote that is not closed", async () => {
    saves = 0;
    deletes = 0;
    const { captureCharFrame, press, retype } = await renderEditor({ A: "1", B: "2" });
    await retype(['A="1', "B=2"]);
    expect(captureCharFrame()).toContain('Line 1: Unterminated " quote');
    expect(editor?.validation.secrets.map((s) => [s.key, s.value])).toEqual([["B", "2"]]);
    await press("s", { ctrl: true });
    expect(saves).toBe(0);
    expect(deletes).toBe(0);
  });

  test("reads an inline comment as a comment and colors it as one", async () => {
    const theme: Theme = {
      ...relic.dark,
      syntax: { ...relic.dark.syntax, value: "#00ff00", comment: "#0000ff" },
    };
    const { captureSpans, retype } = await renderEditor({ PORT: "1" }, { theme });
    await retype(["PORT=3000 # dev", "export A=1"]);
    expect(editor?.validation.secrets.map((s) => [s.key, s.value])).toEqual([
      ["PORT", "3000"],
      ["A", "1"],
    ]);
    const spans = captureSpans().lines.flatMap((line) => line.spans);
    const colorOf = (text: string) => spans.find((s) => s.text.includes(text))?.fg;
    expect(colorOf("3000")).toEqual(RGBA.fromHex("#00ff00"));
    expect(colorOf("# dev")).toEqual(RGBA.fromHex("#0000ff"));
  });

  test("keeps the format while a line can't be read", async () => {
    const { captureSpans, press, retype } = await renderEditor({ A: "1" });
    const hintColor = () =>
      captureSpans()
        .lines.flatMap((line) => line.spans)
        .find((s) => s.text.includes("as JSON"))?.fg;
    const enabled = hintColor();
    await retype(["A=1", "FOO"]);
    expect(enabled).toBeDefined();
    expect(hintColor()).not.toEqual(enabled);
    await press("t", { ctrl: true });
    expect(editor?.format).toBe("env");
    expect(editor?.content).toBe("A=1\nFOO");

    await retype(["A=1", "FOO=2"]);
    expect(hintColor()).toEqual(enabled);
    await press("t", { ctrl: true });
    expect(editor?.format).toBe("json");
    expect(editor?.validation.secrets.map((s) => s.key)).toEqual(["A", "FOO"]);
  });
});

describe("entryLine", () => {
  test("finds the line of a secret in JSON", () => {
    const text = JSON.stringify(
      [
        { key: "A", value: "has ] and { in it" },
        { key: "B", value: { nested: [1, 2] } },
        "not an object",
      ],
      null,
      2,
    );
    expect(entryLine(text, 0)).toBe(2);
    expect(entryLine(text, 1)).toBe(6);
    expect(entryLine(text, 2)).toBe(text.split("\n").length - 1);
    expect(entryLine(text, 3)).toBeNull();
    expect(entryLine("[]", 0)).toBeNull();
  });
});

describe("fitLines and linkRows", () => {
  test("cut what does not fit and mark the cut", () => {
    expect(fitLines(["one", "two"], 2, 10)).toEqual(["one", "two"]);
    expect(fitLines(["one", "two", "three"], 2, 10)).toEqual(["one", "two…"]);
    expect(fitLines(["one", "a long line"], 1, 4)).toEqual(["one…"]);
    expect(fitLines(["one"], 0, 10)).toEqual([]);

    expect(linkRows("abcdefgh", 4, 4)).toEqual(["abcd", "efgh"]);
    expect(linkRows("abcdefghij", 4, 2)).toEqual(["abcd", "efg…"]);
    expect(linkRows("abcdefgh", 4, 0)).toEqual([]);
  });
});

describe("highlightContent", () => {
  const roles = (content: string, format: "env" | "json") =>
    highlightContent(content, format).map((line) =>
      line.map((part) => `${part.role}:${part.text}`),
    );

  test("names what each part of a .env line is", () => {
    expect(roles("# note\nA=1", "env")).toEqual([
      ["comment:# note"],
      ["key:A", "punctuation:=", "value:1"],
    ]);
    expect(roles("A='{\n  \"b\": 1\n}' tail", "env")).toEqual([
      ["key:A", "punctuation:=", "value:'{"],
      ['value:  "b": 1'],
      ["value:}'", "comment: tail"],
    ]);
  });

  test("names the comment after an unquoted .env value", () => {
    expect(roles("A=1 # note\nB=a#b\nC=#note\nD='a # b'\nE=`a # b`", "env")).toEqual([
      ["key:A", "punctuation:=", "value:1", "comment: # note"],
      ["key:B", "punctuation:=", "value:a#b"],
      ["key:C", "punctuation:=", "value:", "comment:#note"],
      ["key:D", "punctuation:=", "value:'a # b'"],
      ["key:E", "punctuation:=", "value:`a # b`"],
    ]);
  });

  test("names what each part of a JSON line is", () => {
    expect(roles('{"key": "A", "n": 1, "on": true}', "json")).toEqual([
      [
        "punctuation:{",
        'key:"key"',
        "punctuation::",
        "text: ",
        'value:"A"',
        "punctuation:,",
        "text: ",
        'key:"n"',
        "punctuation::",
        "text: ",
        "number:1",
        "punctuation:,",
        "text: ",
        'key:"on"',
        "punctuation::",
        "text: ",
        "keyword:true",
        "punctuation:}",
      ],
    ]);
  });
});

describe("CheckoutRedirectModal", () => {
  test("says where the checkout is and waits for the payment", async () => {
    const url = `https://checkout.example.com/c/pay/${"a1B2".repeat(30)}`;
    let close = noop;
    function Checkout() {
      const [checkoutUrl, setCheckoutUrl] = useState<string | null>(url);
      close = () => setCheckoutUrl(null);
      return <CheckoutRedirectModal checkoutUrl={checkoutUrl} onClose={noop} />;
    }
    const { captureCharFrame, step } = await render(<Checkout />);
    try {
      const frame = captureCharFrame();
      expect(frame).toContain("Upgrade to Pro");
      expect(frame).toContain("Preparing checkout");
      expect(frame).toContain("If the page did not open, go to:");
      expect(frame).toContain("enter open link");
      // The link has no spaces, so it is cut where the row ends and loses nothing.
      const shown = frame
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("https://") || /^[a1B2]+$/.test(line))
        .join("");
      expect(shown).toBe(url);
    } finally {
      // Closing clears the timer that opens a browser.
      await step(() => close());
    }
    expect(captureCharFrame()).not.toContain("Upgrade to Pro");
  });
});

describe("ProWelcomeModal", () => {
  test("says what changed and closes on enter", async () => {
    let closed = 0;
    const { captureCharFrame, enter } = await render(
      <ProWelcomeModal visible={true} onClose={() => closed++} />,
    );
    const frame = captureCharFrame();
    expect(frame).toContain("Your plan is now Pro");
    expect(frame).toContain("You can add more projects and share them.");
    await enter();
    expect(closed).toBe(1);
  });
});

describe("AgentRunsView", () => {
  const run = {
    id: "run_1",
    status: "finished",
    requestedAt: Date.now() - 3_600_000,
    environment: "development",
    folder: "api",
    keys: ["DATABASE_URL"],
    allKeys: false,
    denialReason: null,
    started: true,
    exitCode: 0,
    signal: null,
    timedOut: false,
    userEmail: "can@example.com",
  } as unknown as AgentRun;

  test("lists what came of each run and the keys it got", async () => {
    let closed = 0;
    const { captureCharFrame, escape } = await render(
      <AgentRunsView
        runs={[run, { ...run, id: "run_2" as AgentRun["id"], status: "denied", allKeys: true }]}
        isLoading={false}
        error={null}
        onClose={() => closed++}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toMatch(/When +Result +Environment +By +Keys/);
    expect(frame).toMatch(/1h ago +exit 0 +development\/api +can@example\.com +DATABASE_URL/);
    expect(frame).toMatch(/1h ago +failed +development\/api +can@example\.com +all keys/);
    await escape();
    expect(closed).toBe(1);
  });

  test("says when there is nothing to list", async () => {
    const { captureCharFrame } = await render(
      <AgentRunsView runs={[]} isLoading={false} error={null} onClose={noop} />,
    );
    expect(captureCharFrame()).toContain("No agent has asked to run a command yet.");
  });

  test("offers the suggestion only where the CLI can make one", async () => {
    let asked = 0;
    const first = await render(
      <AgentRunsView
        runs={[run]}
        isLoading={false}
        error={null}
        onSuggest={() => asked++}
        onClose={noop}
      />,
    );
    expect(first.captureCharFrame()).toContain("smaller policy");
    await first.press("s");
    expect(asked).toBe(1);
    await first.close();
    const second = await render(
      <AgentRunsView runs={[run]} isLoading={false} error={null} onClose={noop} />,
    );
    expect(second.captureCharFrame()).not.toContain("smaller policy");
  });
});

describe("AgentPassesView", () => {
  const pass: AgentPass = {
    id: "pass_0123456789abcdef",
    pid: 1,
    projectId: "proj_1",
    entries: [
      { rule: 1, environment: "development", keys: ["DATABASE_URL", "REDIS_URL"] },
      { rule: 3, environment: "development", keys: ["DATABASE_URL"] },
    ],
    approvedAt: Date.now(),
    endsAt: Date.now() + 65 * 60_000 - 1_000,
    maxRuns: 10,
    runsLeft: 7,
    endsOnSleep: true,
  };
  const layout = { width: 104, inner: 100, rows: 11, top: 4 };
  const view = (props: Partial<Parameters<typeof AgentPassesView>[0]>) => (
    <AgentPassesView
      passes={[pass]}
      error={null}
      layout={layout}
      onEnd={noop}
      onBack={noop}
      {...props}
    />
  );

  test("lists what is left of each pass and ends the selected one", async () => {
    const ended: string[] = [];
    let back = 0;
    const { captureCharFrame, press, escape } = await render(
      view({ onEnd: (id) => ended.push(id), onBack: () => back++ }),
      120,
    );
    const frame = captureCharFrame();
    expect(frame).toMatch(/Time left +Runs left +Entries +Environment +Keys/);
    expect(frame).toMatch(/1 h 5 min +7 of 10 +1, 3 +development +DATABASE_URL, REDIS_URL/);
    await press("x");
    expect(ended).toEqual([pass.id]);
    await escape();
    expect(back).toBe(1);
  });

  test("says when there is none, and when one did not end", async () => {
    const none = await render(view({ passes: [] }));
    expect(none.captureCharFrame()).toContain("No agent has a job pass now.");
    const failed = await render(view({ error: "The pass did not end." }));
    expect(failed.captureCharFrame()).toContain("The pass did not end.");
  });
});

describe("PolicySuggestionView", () => {
  const entry: EntryReport = {
    entry: 1,
    environment: "development",
    requests: 96,
    uncertain: 3,
    unused: false,
    unusedKeys: ["REDIS_URL"],
    profile: null,
    reason: null,
  };
  const layout = { width: 84, inner: 80, rows: 11, top: 4 };
  const unused = { ...entry, entry: 2, environment: "staging", requests: 0, uncertain: 0 };

  test("lists the count behind each suggestion and the next step", async () => {
    let back = 0;
    const { captureCharFrame, escape } = await render(
      <PolicySuggestionView
        result={{ entries: [entry, { ...unused, unused: true, unusedKeys: [] }] }}
        layout={layout}
        onBack={() => back++}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toMatch(/Entry +Environment +Requests +Suggestion/);
    expect(frame).toMatch(/1 +development +96 \(\+3\?\) +remove REDIS_URL/);
    expect(frame).toMatch(/2 +staging +0 +remove the entry/);
    expect(frame).toContain("relic agent suggest");
    await escape();
    expect(back).toBe(1);
  });

  test("says why there is nothing to compare", async () => {
    const { captureCharFrame } = await render(
      <PolicySuggestionView
        result={{ problem: "No policy here." }}
        layout={layout}
        onBack={noop}
      />,
    );
    expect(captureCharFrame()).toContain("No policy here.");
  });
});

describe("UsageView", () => {
  const row = (name: string, over = {}) =>
    ({
      keyCount: 4,
      app: {
        id: name,
        name,
        places: [
          { kind: "repository", device: "cans-macbook" },
          { kind: "ci", device: null },
        ],
        state: "active",
        confirmed: false,
        usedAfterRetirement: false,
        lastSeenAt: Date.now() - 3_600_000,
        ...over,
      },
    }) as unknown as UsageRow;

  test("lists each app with its places, state and number of keys", async () => {
    let closed = 0;
    const { captureCharFrame, escape } = await render(
      <UsageView
        rows={[row("fono"), row("yep", { state: "quiet" })]}
        note="Nobody read 2 keys for 60 days: relic usage unread"
        isLoading={false}
        error={null}
        onClose={() => closed++}
      />,
    );
    const frame = captureCharFrame();
    expect(frame).toMatch(/App +Where +State +Last read +Keys/);
    expect(frame).toMatch(/fono +cans-macbook, CI +active .* 4/);
    expect(frame).toMatch(/yep .*quiet\?/);
    expect(frame).toContain("Nobody read 2 keys");
    await escape();
    expect(closed).toBe(1);
  });

  test("says when there is nothing to list", async () => {
    const { captureCharFrame } = await render(
      <UsageView rows={[]} note={null} isLoading={false} error={null} onClose={noop} />,
    );
    expect(captureCharFrame()).toContain("No app has read a key of this project yet.");
  });
});
