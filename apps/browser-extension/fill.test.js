import { afterEach, expect, test } from "bun:test";
import { fillLogin } from "./fill.js";

const origin = "https://account.example.test:8443";
const pair = { username: "synthetic-user", password: "synthetic-password" };
const documentId = "1abc".repeat(8);
const original = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else delete globalThis.window;
});

// No browser, vault or native process. Reading either input's value fails the test.
function fixture() {
  const tab = {
    active: true,
    id: 7,
    windowId: 3,
    status: "complete",
    url: `${origin}/login?private`,
  };
  const form = { method: "post", target: "", action: `${origin}/session` };
  const writes = [];
  function field(type, autocomplete, left) {
    return {
      type,
      autocomplete,
      form,
      required: true,
      willValidate: true,
      validity: { valueMissing: true },
      matches: () => false,
      closest: () => null,
      checkVisibility: () => true,
      getBoundingClientRect: () => ({ left, top: 50, width: 100, height: 30 }),
      get value() {
        throw new Error("unexpected input read");
      },
      set value(value) {
        writes.push([type, value]);
      },
    };
  }
  const user = field("email", "username", 0);
  const pass = field("password", "current-password", 150);
  const fields = [user, pass];
  const page = {
    readyState: "complete",
    visibilityState: "visible",
    querySelector: () => null,
    querySelectorAll: (query) => (query === "form" ? [form] : fields),
    elementFromPoint: (x) => (x < 150 ? fields[0] : fields[1]),
  };
  const win = Object.assign(new EventTarget(), {
    document: page,
    origin,
    location: new URL(tab.url),
    length: 0,
    isSecureContext: true,
    navigation: Object.assign(new EventTarget(), { currentEntry: {} }),
  });
  win.top = win;
  globalThis.window = win;
  const state = {
    tab,
    form,
    page,
    win,
    fields,
    replacePassword: () => (fields[1] = field("password", "current-password", 150)),
    user,
    pass,
    writes,
    documentId,
    reply: pair,
    messages: [],
    injections: [],
    onApprove: () => {},
    onFill: () => {},
  };
  const api = {
    tabs: { get: async () => tab },
    windows: { getCurrent: async () => ({ focused: true }) },
    scripting: {
      executeScript: async ({ target, world, func, args }) => {
        state.injections.push({ target, world, step: args[2], login: args[3] });
        if (args[2] === "fill") state.onFill();
        return [{ frameId: 0, documentId: state.documentId, result: func(...args) }];
      },
    },
    runtime: {
      sendNativeMessage: async (host, message) => {
        state.messages.push({ host, message });
        state.onApprove();
        return state.reply;
      },
    },
  };
  return Object.assign(state, { run: () => fillLogin(api, { ...tab }) });
}

test("only the last isolated, document-pinned injection gets the selected pair", async () => {
  const f = fixture();
  expect(await f.run()).toBe(true);
  expect(f.messages).toEqual([
    {
      host: "com.withrelic.browser_fill",
      message: { method: "vault.fill", origin, documentId },
    },
  ]);
  const doc = { tabId: 7, documentIds: [documentId] };
  expect(f.injections).toEqual([
    { target: { tabId: 7, frameIds: [0] }, world: "ISOLATED", step: "pin", login: null },
    { target: doc, world: "ISOLATED", step: "check", login: null },
    { target: doc, world: "ISOLATED", step: "fill", login: pair },
  ]);
  expect(f.writes).toEqual([
    ["email", pair.username],
    ["password", pair.password],
  ]);
});

test("unsupported or ambiguous forms never request a login", async () => {
  for (const change of [
    (f) => (f.tab.url = "http://account.example.test/login"),
    (f) => (f.win.top = {}),
    (f) => (f.win.length = 1),
    (f) => (f.win.origin = "null"),
    (f) => (f.page.querySelector = () => ({ formAction: "https://other.test" })),
    (f) => (f.page.querySelectorAll = () => []),
    (f) => (f.form.method = "get"),
    (f) => (f.form.target = "_blank"),
    (f) => (f.form.action = "https://account.example.test/session"),
    (f) => (f.form.action = "javascript:void(0)"),
    (f) => f.fields.push(f.pass),
    (f) => (f.pass.form = {}),
    (f) => (f.pass.autocomplete = "new-password"),
    (f) => (f.user.required = false),
    (f) => (f.pass.matches = () => true),
    (f) => (f.user.validity.valueMissing = false),
    (f) => (f.pass.willValidate = false),
    (f) => (f.user.checkVisibility = () => false),
    (f) => (f.page.elementFromPoint = () => null),
  ]) {
    const f = fixture();
    change(f);
    expect(await f.run()).toBe(false);
    expect(f.messages).toEqual([]);
    expect(f.writes).toEqual([]);
  }
});

test("no credential injection after denial, unexpected response or target change", async () => {
  for (const change of [
    (f) => (f.reply = { ok: false }),
    (f) => (f.reply = { ...pair, note: "extra" }),
    (f) => (f.reply = { ...pair, password: "" }),
    (f) => (f.tab.active = false),
    (f) => f.tab.id++,
    (f) => (f.tab.url = `${origin}/other`),
    (f) => (f.tab.pendingUrl = `${origin}/next`),
    (f) => (f.documentId = "f".repeat(32)),
    (f) => (f.win.navigation.currentEntry = {}),
    (f) => f.win.navigation.dispatchEvent(new Event("navigate")),
    (f) => f.win.dispatchEvent(new Event("pagehide")),
    (f) => (f.page.visibilityState = "hidden"),
    (f) => (f.form.action = "https://other.test/"),
    (f) => (f.pass.validity.valueMissing = false),
    (f) => f.replacePassword(),
  ]) {
    const f = fixture();
    f.onApprove = () => change(f);
    expect(await f.run()).toBe(false);
    expect(f.injections.every(({ login }) => login === null)).toBe(true);
    expect(f.writes).toEqual([]);
  }
});

test("recheck emptiness synchronously at delivery before writing either field", async () => {
  const f = fixture();
  f.onFill = () => {
    f.pass.validity.valueMissing = false;
  };
  expect(await f.run()).toBe(false);
  expect(f.writes).toEqual([]);
});
