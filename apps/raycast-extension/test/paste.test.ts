import { expect, test } from "bun:test";
import { pasteOrCopy } from "../src/lib/paste";

type App = { name: string; path: string; bundleId?: string };
const EDITOR: App = { name: "Editor", path: "/Applications/Editor.app", bundleId: "com.editor" };
const CHAT: App = { name: "Chat", path: "/Applications/Chat.app", bundleId: "com.chat" };

/** `after` is in front from the moment the value is loaded. */
async function run(before: App | undefined, after: App | undefined) {
  const log: string[] = [];
  let front = before;
  const result = await pasteOrCopy({
    frontmostApp: async () => {
      if (!front) throw new Error("No application");
      return front;
    },
    load: async () => {
      front = after;
      return "s3cret";
    },
    paste: async (value) => void log.push(`paste ${value}`),
    copy: async (value) => void log.push(`copy ${value}`),
  });
  return { result, log };
}

test("pastes when the same app is still in front", async () => {
  expect(await run(EDITOR, { ...EDITOR })).toEqual({ result: "pasted", log: ["paste s3cret"] });
});

test("copies when another app came to the front", async () => {
  expect(await run(EDITOR, CHAT)).toEqual({ result: "copied", log: ["copy s3cret"] });
});

test("copies when the app in front is unknown", async () => {
  const copied = { result: "copied" as const, log: ["copy s3cret"] };
  expect(await run(undefined, EDITOR)).toEqual(copied);
  expect(await run(EDITOR, undefined)).toEqual(copied);
  expect(await run(undefined, undefined)).toEqual(copied);
});

test("compares paths when an app has no bundle identifier", async () => {
  const app = (path: string) => ({ name: "Tool", path });
  expect((await run(app("/a.app"), app("/a.app"))).result).toBe("pasted");
  expect((await run(app("/a.app"), app("/b.app"))).result).toBe("copied");
});
