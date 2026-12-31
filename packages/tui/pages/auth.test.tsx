/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import {
  generateRecoveryCode,
  matchesDeviceLinkCode,
  sealForDevice,
  unwrapWithRecoveryCode,
  wrapWithRecoveryCode,
} from "@repo/crypto/unlock";
import { act, type ReactNode, useSyncExternalStore } from "react";
import {
  accountKeys,
  accountPrivateKey,
  client,
  device as saved,
  PASSWORD,
  resetAccount,
  server,
  writesOf,
} from "../testing/account";
import { DOT_POINT, DOT_TICK } from "../utils/dots";

const noop = () => {};
const NEW_PASSWORD = "C0rrect-horse";

// What the mocked hooks answer. `arrive` changes it the way an answer from the server would.
const IDLE = {
  status: "idle",
  userCode: null as string | null,
  verificationUri: null as string | null,
  isLoading: false,
  error: null as Error | null,
};
const device = { ...IDLE };
// Like the hook: asking for a code clears the last error, and stopping clears the code.
const startAuth = mock(async () => arrive({ status: "pending", error: null }));
const cancelAuth = mock(() => arrive({ status: "idle", userCode: null, verificationUri: null }));
const storeUserKeys = mock(async (keys: typeof accountKeys) => {
  server.keys = keys;
});

const watchers = new Set<() => void>();
let version = 0;
function arrive(patch: Partial<typeof device>) {
  Object.assign(device, patch);
  version += 1;
  for (const watcher of watchers) watcher();
}
function useVersion() {
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => version,
  );
}

mock.module("../convex/hooks/useDeviceAuth", () => ({
  useDeviceAuth: () => {
    useVersion();
    return { ...device, startAuth, cancel: cancelAuth };
  },
}));

mock.module("../convex/hooks/useUserKeys", () => ({
  useUserKeys: () => ({
    checkHasKeys: async () => server.keys !== null,
    storeUserKeys,
  }),
}));

mock.module("@repo/logger", () => ({
  trackEvent: noop,
  trackError: noop,
  createLogger: () => ({ error: noop, debug: noop, info: noop, warn: noop }),
}));

// Nobody wants a browser to open while the tests run.
const openedUrls: string[] = [];
mock.module("open", () => ({
  default: async (url: string) => {
    openedUrls.push(url);
  },
}));

const { ProtectedApi, setProtectedApi } = await import("../api");
const { PasswordInput } = await import("../components/PasswordInput");
const { ErrorBoundary } = await import("../components/shared/ErrorBoundary");
const { Toast } = await import("../components/ui/Toast");
const { TaskProvider } = await import("../hooks/useTaskQueue");
const { LoginPage } = await import("./LoginPage");
const { PasswordSetupPage } = await import("./PasswordSetupPage");

type Setup = Awaited<ReturnType<typeof testRender>>;
type Step = string | ((input: Setup["mockInput"]) => void | Promise<void>);
let current: Setup | null = null;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  await current?.renderOnce();
}

async function render(node: ReactNode, width = 100, height = 30) {
  current = await testRender(
    <TaskProvider>
      {node}
      <Toast />
    </TaskProvider>,
    { width, height },
  );
  // Every component that measures the terminal listens for a resize; a dialog brings the page
  // past the ten listeners Node warns about.
  current.renderer.setMaxListeners(64);
  await settle();
  return current;
}

/** Sends the steps one key at a time, so each key meets the screen the key before it made. */
async function press(...steps: Step[]) {
  for (const step of steps) {
    for (const key of typeof step === "string" ? [...step] : [step]) {
      await act(async () => {
        if (typeof key === "string") current?.mockInput.pressKey(key);
        else if (current) await key(current.mockInput);
      });
      await settle();
    }
  }
}

/** Waits for work that takes real time, such as deriving a key from a password. */
async function until(done: () => boolean, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!done() && Date.now() < end) await settle();
}

const ctrl = (key: string) => (input: Setup["mockInput"]) => input.pressKey(key, { ctrl: true });
const enter = (input: Setup["mockInput"]) => input.pressEnter();
const tab = (input: Setup["mockInput"]) => input.pressTab();
// The input parser waits 20 ms to tell a lone escape from the start of a sequence.
const escape = async (input: Setup["mockInput"]) => {
  input.pressEscape();
  await new Promise((resolve) => setTimeout(resolve, 30));
};
const frame = () => current?.captureCharFrame() ?? "";
const lineWith = (text: string) =>
  frame()
    .split("\n")
    .find((line) => line.includes(text)) ?? "";
const rowOf = (text: string) =>
  frame()
    .split("\n")
    .findIndex((line) => line.includes(text));

beforeEach(() => {
  Object.assign(device, IDLE);
  resetAccount();
  setProtectedApi(new ProtectedApi({ client, getJwt: async () => "a.b.c" }));
  openedUrls.length = 0;
  startAuth.mockClear();
  cancelAuth.mockClear();
  storeUserKeys.mockClear();
});

// The renderer takes the screen down with it, which React wants inside `act`.
function close() {
  act(() => current?.renderer.destroy());
  current = null;
}

afterEach(close);

describe("LoginPage", () => {
  test("shows the logo and one action, and no slogan", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    expect(frame()).toContain("██████████");
    expect(frame()).not.toContain("Secrets for your code");
    expect(frame()).toContain("Log in with your browser");
    expect(frame()).toContain("enter log in");
    expect(frame()).toContain("q quit");
    expect(frame()).not.toContain("ctrl+p");
  });

  test("fills in the code and the address without moving anything", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    const buttonRow = rowOf("Log in with your browser");
    const logoRow = rowOf("██████████");

    await press(enter);
    expect(startAuth).toHaveBeenCalledTimes(1);
    expect(frame()).toContain("Asking the server for a code");

    await act(async () =>
      arrive({
        status: "pending",
        userCode: "WDJBMJHT",
        verificationUri: "https://withrelic.com/device?user_code=WDJB-MJHT",
      }),
    );
    await settle();
    expect(frame()).toContain("Check that your browser shows this code.");
    expect(lineWith("Code")).toContain("WDJB-MJHT");
    expect(frame()).toContain("https://withrelic.com/device?user_code=WDJB-MJHT");
    expect(frame()).toContain("Waiting for you to approve it in the browser");
    expect(frame()).toContain("enter open link");
    expect(rowOf("Log in with your browser")).toBe(buttonRow);
    expect(rowOf("██████████")).toBe(logoRow);
  });

  test("goes back with esc", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    await press(enter, escape);
    expect(cancelAuth).toHaveBeenCalledTimes(1);
    expect(frame()).toContain("enter log in");
    expect(frame()).not.toContain("Asking the server");
  });

  test("drops the dead code when it has expired and starts again with enter", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    const buttonRow = rowOf("Log in with your browser");
    await press(enter);
    await act(async () =>
      arrive({
        status: "expired",
        userCode: "WDJBMJHT",
        verificationUri: "https://withrelic.com/device?user_code=WDJB-MJHT",
        error: new Error("Device code expired"),
      }),
    );
    await settle();
    expect(frame()).toContain("The code expired");
    expect(frame()).not.toContain("WDJB-MJHT");
    expect(frame()).not.toContain("Device code expired");
    expect(frame()).toContain("enter log in again");
    expect(rowOf("Log in with your browser")).toBe(buttonRow);

    await press(enter);
    expect(cancelAuth).toHaveBeenCalledTimes(1);
    expect(startAuth).toHaveBeenCalledTimes(2);
    expect(frame()).toContain("Asking the server for a code");
    expect(frame()).not.toContain("The code expired");
  });

  test("gives the reason under the state when the request fails", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    await press(enter);
    await act(async () => arrive({ status: "error", error: new Error("fetch failed") }));
    await settle();
    expect(rowOf("fetch failed")).toBe(rowOf("Something went wrong") + 1);
  });

  test("does not take the end of a stopped login for a failure of the next one", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    await press(enter, escape, enter);
    expect(startAuth).toHaveBeenCalledTimes(2);
    await act(async () =>
      arrive({ status: "pending", userCode: "WDJBMJHT", error: new Error("Polling stopped") }),
    );
    await settle();
    expect(frame()).toContain("Waiting for you to approve it in the browser");
    expect(lineWith("Code")).toContain("WDJB-MJHT");
    expect(frame()).not.toContain("Polling stopped");
  });

  test("leaves the logo out in a short terminal", async () => {
    await render(<LoginPage onLogin={async () => {}} />, 60, 16);
    expect(frame()).not.toContain("█");
    expect(frame().split("\n")[0]).toContain("relic");
    expect(frame()).toContain("Log in with your browser");
  });
});

/** The screen between logging in and the projects. */
async function renderSetup(hasExistingKeys: boolean, size: [number, number] = [100, 30]) {
  const onDone = mock(() => {});
  const onLogout = mock(async () => {});
  await render(
    <PasswordSetupPage
      hasExistingKeys={hasExistingKeys}
      account={{ userId: "u1", email: "ada@example.com" }}
      onDone={onDone}
      onLogout={onLogout}
    />,
    ...size,
  );
  return { onDone, onLogout };
}

const RECOVERY_ROW = /[0-9A-Z]{4} - [0-9A-Z]{4} - [0-9A-Z]{4} - [0-9A-Z]{4}/g;
/** The recovery code on the screen, as a person would write it down. */
const shownCode = () => (frame().match(RECOVERY_ROW) ?? []).join(" - ").replaceAll(" ", "");

/** Types the groups of the code that the screen asks for. */
async function typeGroups(code: string) {
  for (const [, group] of frame().matchAll(/Group ([1-8])/g)) {
    await press(code.split("-")[Number(group) - 1]!.toLowerCase(), enter);
  }
}

async function addRecoveryCode(): Promise<string> {
  const code = await generateRecoveryCode();
  const copy = await wrapWithRecoveryCode(accountPrivateKey, accountKeys.publicKey, code);
  server.copies = [{ ...copy, id: "c1", kind: "recovery_code", createdAt: Date.now() }];
  return code;
}

describe("PasswordSetupPage, the first setup", () => {
  beforeEach(() => {
    server.keys = null;
  });

  async function createPassword() {
    const calls = await renderSetup(false);
    await press(PASSWORD, tab, PASSWORD, enter);
    await until(() => shownCode() !== "");
    return calls;
  }

  test("says once what the password encrypts and lists what it needs", async () => {
    await renderSetup(false);
    expect(frame()).toContain("Create your master password");
    expect(frame()).toContain("It encrypts your private key on this device.");
    expect(frame().match(/private key/g)).toHaveLength(1);
    expect(frame()).toContain("Confirm password");
    expect(frame()).not.toContain("Forgot your password?");
    expect(lineWith("At least 8 characters")).toContain(DOT_POINT);

    await press("Tr0ub4dor");
    expect(frame()).not.toContain("Tr0ub4dor");
    expect(lineWith("At least 8 characters")).toContain(DOT_TICK);
    expect(lineWith("One number")).toContain(DOT_TICK);
    expect(lineWith("One special character")).toContain(DOT_POINT);
    expect(lineWith("Both passwords match")).toContain(DOT_POINT);
  });

  test("creates the keys, and saves the recovery code once two groups are typed back", async () => {
    const { onDone } = await renderSetup(false);
    await press(PASSWORD, enter);
    // The two passwords are not the same yet, so nothing is sent.
    expect(storeUserKeys).not.toHaveBeenCalled();
    await press(PASSWORD, enter);
    await until(() => shownCode() !== "");

    const stored = storeUserKeys.mock.calls[0]![0];
    expect(Object.keys(stored).sort()).toEqual(["encryptedPrivateKey", "publicKey", "salt"]);
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);
    expect(saved.password).toBe(PASSWORD);

    const code = shownCode();
    await press(enter, "0000", enter, "0000", enter);
    expect(frame()).toMatch(/That is not group [1-8]/);
    expect(server.copies).toEqual([]);

    // Back at the code, and through it again.
    await press(escape);
    expect(shownCode()).toBe(code);
    await press(enter);
    await typeGroups(code);
    await until(() => onDone.mock.calls.length > 0);
    expect(server.copies).toHaveLength(1);
    expect(JSON.stringify(server.writes)).not.toContain(code);
    await unwrapWithRecoveryCode(server.copies[0]!, stored.publicKey, code);
  });

  test("says what skipping the code means, and saves nothing then", async () => {
    const { onDone } = await createPassword();
    expect(frame().replace(/\s+/g, " ")).toContain(
      "If you skip this and forget your master password, nobody can open your secrets.",
    );
    expect(frame()).toContain("s skip");
    await press("s");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(server.copies).toEqual([]);
  });

  test("keeps the same code when it could not be saved, and tries again", async () => {
    const { onDone } = await createPassword();
    const code = shownCode();
    server.failures.set("unlockMethod:saveRecoveryCode", new Error("network down"));
    await press(enter);
    await typeGroups(code);
    await until(() => frame().includes("network down"));
    expect(onDone).not.toHaveBeenCalled();
    await press(enter);
    await until(() => onDone.mock.calls.length > 0);
    await unwrapWithRecoveryCode(server.copies[0]!, server.keys!.publicKey, code);
  });

  test("keeps the code and the keys on the screen in a short terminal", async () => {
    await renderSetup(false, [60, 16]);
    await press(PASSWORD, tab, PASSWORD, enter);
    await until(() => shownCode() !== "");
    expect(shownCode()).toHaveLength(39);
    expect(frame()).toContain("s skip");
  });
});

describe("PasswordSetupPage, unlocking", () => {
  test("unlocks with the right password and refuses a wrong one", async () => {
    const { onDone } = await renderSetup(true);
    expect(frame()).toContain("Enter your master password");
    expect(frame()).not.toContain("At least 8 characters");

    await press("wrong-password", enter);
    await until(() => frame().includes("Incorrect password"));
    expect(frame()).toContain("Incorrect password");
    expect(onDone).not.toHaveBeenCalled();
    expect(saved.password).toBeNull();

    // ctrl+u empties the field.
    await press(ctrl("u"), PASSWORD, enter);
    await until(() => onDone.mock.calls.length > 0);
    expect(saved.password).toBe(PASSWORD);
  });

  test("asks before logging out", async () => {
    const { onLogout } = await renderSetup(true);
    expect(frame()).toContain("ctrl+l log out");
    await press(ctrl("l"));
    expect(frame()).toContain("Log out?");
    await press("n");
    expect(frame()).not.toContain("Log out?");
    expect(onLogout).not.toHaveBeenCalled();
    await press(ctrl("l"), "y");
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  test("goes from a forgotten password over the recovery code to a new one", async () => {
    const code = await addRecoveryCode();
    const { onDone } = await renderSetup(true);
    await press(ctrl("r"));
    expect(frame()).toContain("Enter your recovery code");

    await press(`${code.slice(0, -1)}${code.endsWith("0") ? "1" : "0"}`, enter);
    await until(() => frame().includes("This isn't a recovery code"));
    // Any case and no dashes do as well.
    await press(ctrl("u"), code.toLowerCase().replaceAll("-", ""), enter);
    await until(() => frame().includes("Set a new master password"));

    await press(NEW_PASSWORD, tab, NEW_PASSWORD, enter);
    await until(() => onDone.mock.calls.length > 0);
    expect(writesOf("userKey:updatePassword")).toMatchObject([{ resetWith: "recovery_code" }]);
    expect(server.keys!.publicKey).toBe(accountKeys.publicKey);
    expect(saved.password).toBe(NEW_PASSWORD);
    expect(server.copies).toHaveLength(1);
  });

  test("keeps the old password when the person wants no new one", async () => {
    const code = await addRecoveryCode();
    const { onDone } = await renderSetup(true);
    // The ways in are rows as well.
    await press(
      (input) => input.pressArrow("down"),
      (input) => input.pressArrow("down"),
      enter,
    );
    await press(code, enter);
    await until(() => frame().includes("Set a new master password"));
    await press(escape);
    await until(() => onDone.mock.calls.length > 0);
    expect(server.writes).toEqual([]);
    expect(saved.privateKey).not.toBeNull();
    expect(saved.password).toBeNull();
  });

  test("says when the account has no recovery code, or a newer one", async () => {
    await renderSetup(true);
    await press(ctrl("r"), await generateRecoveryCode(), enter);
    await until(() => frame().includes("This account has no recovery code."));
    await addRecoveryCode();
    await press(enter);
    await until(() => frame().includes("This is not your current recovery code."));
    await press(escape);
    expect(frame()).toContain("Enter your master password");
  });

  test("gets the key from another device that shows the same code", async () => {
    const { onDone } = await renderSetup(true);
    await press(ctrl("o"));
    await until(() => lineWith("Code ") !== "");
    const code = lineWith("Code ").trim().split(" ")[1]!;
    const [link] = server.links;
    expect(await matchesDeviceLinkCode(code, link!.publicKey, accountKeys.publicKey)).toBe(true);
    expect(openedUrls[0]).toEndWith(`/dashboard/unlock-device#${code}`);
    // The code is what shows a swapped key, so the server must not learn it.
    expect(JSON.stringify(server.writes)).not.toContain(code);

    Object.assign(link!, {
      status: "approved",
      sealedPrivateKey: await sealForDevice(
        accountPrivateKey,
        accountKeys.publicKey,
        link!.publicKey,
      ),
    });
    await until(() => onDone.mock.calls.length > 0);
    expect(saved.privateKey).not.toBeNull();
    expect(saved.password).toBeNull();
    expect(server.links).toEqual([]);
  });

  test("says when the request was denied, asks again with enter and deletes it with esc", async () => {
    const { onDone } = await renderSetup(true);
    await press(ctrl("o"));
    await until(() => server.links.length > 0);
    server.links[0]!.status = "denied";
    await until(() => frame().includes("The request was denied"));
    expect(lineWith("Code ")).toBe("");

    await press(enter);
    await until(() => lineWith("Code ") !== "");
    expect(server.links).toHaveLength(1);
    await press(escape);
    expect(frame()).toContain("Enter your master password");
    await until(() => server.links.length === 0);
    expect(server.links).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  test("says when the request has expired", async () => {
    await renderSetup(true);
    await press(ctrl("o"));
    await until(() => server.links.length > 0);
    server.links = [];
    await until(() => frame().includes("The code expired"));
    expect(frame()).toContain("enter new code");
  });
});

describe("PasswordInput", () => {
  test("gives the current and the new password when all of it holds", async () => {
    const onSubmit = mock((_password: string, _newPassword?: string) => {});
    await render(<PasswordInput mode="change" onSubmit={onSubmit} />);
    await press("old-Passw0rd", tab, PASSWORD, tab, "something else", enter);
    expect(onSubmit).not.toHaveBeenCalled();

    await press(ctrl("u"), PASSWORD, enter);
    expect(onSubmit).toHaveBeenCalledWith("old-Passw0rd", PASSWORD);
  });

  test("shows what is typed with ctrl+v and says so", async () => {
    const onRevealChange = mock((_shown: boolean) => {});
    await render(<PasswordInput mode="verify" onSubmit={noop} onRevealChange={onRevealChange} />);
    await press("hunter2");
    expect(frame()).toContain("•••••••");
    await press(ctrl("v"));
    expect(frame()).toContain("hunter2");
    expect(onRevealChange).toHaveBeenLastCalledWith(true);
  });

  test("keeps the row of its error free and leaves with esc", async () => {
    const onCancel = mock(() => {});
    await render(<PasswordInput mode="verify" onSubmit={noop} onCancel={onCancel} error={null} />);
    const before = frame();
    close();
    await render(
      <PasswordInput
        mode="verify"
        onSubmit={noop}
        onCancel={onCancel}
        error="Incorrect password"
      />,
    );
    expect(frame()).toContain("Incorrect password");
    expect(rowOf("Password")).toBe(
      before.split("\n").findIndex((line) => line.includes("Password")),
    );
    await press(escape);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

const HOSTILE = "x\x07\x1b]52;c;ZXZpbA==\x07\x1b[31my\u202ez";
const UNSAFE = /(?!\u200c|\u200d|\n)[\p{Cc}\p{Cf}\u2028\u2029]/u;

describe("text from the server", () => {
  test("is safe in the code, the address and the reason of a login", async () => {
    await render(<LoginPage onLogin={async () => {}} />);
    await press(enter);
    await act(async () =>
      arrive({ status: "pending", userCode: HOSTILE, verificationUri: `https://${HOSTILE}` }),
    );
    await settle();
    expect(lineWith("Code")).toContain("Code x??]52");
    expect(frame()).toContain("https://x??]52");
    expect(UNSAFE.test(frame())).toBe(false);

    await act(async () => arrive({ status: "error", error: new Error(`Refused: ${HOSTILE}`) }));
    await settle();
    expect(frame()).toContain("Refused: x??]52");
    expect(UNSAFE.test(frame())).toBe(false);
  });

  test("is safe in the message of a render error", async () => {
    function Boom(): ReactNode {
      throw new Error(`Could not read ${HOSTILE}`);
    }
    const originalError = console.error;
    console.error = noop;
    try {
      await render(
        <ErrorBoundary onRecover={noop} onQuit={noop}>
          <Boom />
        </ErrorBoundary>,
      );
      expect(frame()).toContain("Could not read x??]52");
      expect(UNSAFE.test(frame())).toBe(false);
    } finally {
      console.error = originalError;
    }
  });
});

describe("ErrorBoundary", () => {
  function Boom(): ReactNode {
    throw new Error("Project is restricted");
  }

  test("says what happened and offers the way home", async () => {
    const onRecover = mock(() => {});
    const originalError = console.error;
    console.error = noop;
    try {
      await render(
        <ErrorBoundary onRecover={onRecover} onQuit={noop}>
          <Boom />
        </ErrorBoundary>,
      );
      expect(frame()).toContain("Something went wrong");
      expect(frame()).toContain("You no longer have access to this project.");
      expect(frame()).toContain("enter go home");
      expect(frame()).toContain("q quit");
    } finally {
      console.error = originalError;
    }
  });
});
