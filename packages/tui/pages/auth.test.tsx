/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { createUserKeys } from "@repo/crypto";
import { act, type ReactNode, useSyncExternalStore } from "react";
import { DOT_POINT, DOT_TICK } from "../utils/dots";

const noop = () => {};
const PASSWORD = "Tr0ub4dor&3";

// What the mocked hooks answer. `arrive` changes it the way an answer from the server would.
const IDLE = {
  status: "idle",
  userCode: null as string | null,
  verificationUri: null as string | null,
  isLoading: false,
  error: null as Error | null,
};
const device = { ...IDLE };
const keys = {
  encryptedPrivateKey: null as string | null,
  salt: null as string | null,
  hasKeysOnServer: false,
};
// Like the hook: asking for a code clears the last error, and stopping clears the code.
const startAuth = mock(async () => arrive({ status: "pending", error: null }));
const cancelAuth = mock(() => arrive({ status: "idle", userCode: null, verificationUri: null }));
const storeUserKeys = mock(async (..._args: unknown[]) => {});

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
    encryptedPrivateKey: keys.encryptedPrivateKey,
    salt: keys.salt,
    checkHasKeys: async () => keys.hasKeysOnServer,
    storeUserKeys,
  }),
}));

mock.module("@repo/logger", () => ({
  trackEvent: noop,
  trackError: noop,
  createLogger: () => ({ error: noop, debug: noop, info: noop, warn: noop }),
}));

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
  Object.assign(keys, { encryptedPrivateKey: null, salt: null, hasKeysOnServer: false });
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

describe("PasswordSetupPage", () => {
  test("says once what the password encrypts and lists what it needs", async () => {
    await render(
      <PasswordSetupPage
        hasExistingKeys={false}
        onComplete={async () => {}}
        onLogout={async () => {}}
      />,
    );
    expect(frame()).toContain("Create your master password");
    expect(frame()).toContain("It encrypts your private key on this device.");
    expect(frame().match(/private key/g)).toHaveLength(1);
    expect(frame()).toContain("Confirm password");
    expect(lineWith("At least 8 characters")).toContain(DOT_POINT);

    await press("Tr0ub4dor");
    expect(frame()).not.toContain("Tr0ub4dor");
    expect(lineWith("At least 8 characters")).toContain(DOT_TICK);
    expect(lineWith("One number")).toContain(DOT_TICK);
    expect(lineWith("One special character")).toContain(DOT_POINT);
    expect(lineWith("Both passwords match")).toContain(DOT_POINT);
  });

  test("creates the keys on this device and hands the password on", async () => {
    const onComplete = mock(async (_password: string) => {});
    await render(
      <PasswordSetupPage
        hasExistingKeys={false}
        onComplete={onComplete}
        onLogout={async () => {}}
      />,
    );
    await press(PASSWORD, enter);
    // The two passwords are not the same yet, so nothing is sent.
    expect(storeUserKeys).not.toHaveBeenCalled();

    await press(PASSWORD);
    expect(lineWith("Both passwords match")).toContain(DOT_TICK);
    await press(enter);
    await until(() => onComplete.mock.calls.length > 0);
    expect(onComplete).toHaveBeenCalledWith(PASSWORD);
    const stored = storeUserKeys.mock.calls[0]?.[0] as Record<string, string>;
    expect(Object.keys(stored).sort()).toEqual(["encryptedPrivateKey", "publicKey", "salt"]);
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);
  });

  test("unlocks with the right password and refuses a wrong one", async () => {
    const created = await createUserKeys(PASSWORD);
    Object.assign(keys, { encryptedPrivateKey: created.encryptedPrivateKey, salt: created.salt });
    const onComplete = mock(async (_password: string) => {});
    await render(
      <PasswordSetupPage hasExistingKeys onComplete={onComplete} onLogout={async () => {}} />,
    );
    expect(frame()).toContain("Enter your master password");
    expect(frame()).not.toContain("At least 8 characters");

    await press("wrong-password", enter);
    await until(() => frame().includes("Incorrect password"));
    expect(frame()).toContain("Incorrect password");
    expect(onComplete).not.toHaveBeenCalled();

    // ctrl+u empties the field.
    await press(ctrl("u"), PASSWORD, enter);
    await until(() => onComplete.mock.calls.length > 0);
    expect(onComplete).toHaveBeenCalledWith(PASSWORD);
  });

  test("asks before logging out", async () => {
    const onLogout = mock(async () => {});
    await render(
      <PasswordSetupPage hasExistingKeys onComplete={async () => {}} onLogout={onLogout} />,
    );
    expect(frame()).toContain("ctrl+l log out");
    await press(ctrl("l"));
    expect(frame()).toContain("Log out?");
    await press("n");
    expect(frame()).not.toContain("Log out?");
    expect(onLogout).not.toHaveBeenCalled();
    await press(ctrl("l"), "y");
    expect(onLogout).toHaveBeenCalledTimes(1);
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
