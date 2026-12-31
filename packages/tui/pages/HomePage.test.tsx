/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { createUserKeys } from "@repo/crypto";
import { act, type ReactNode, useSyncExternalStore } from "react";
import { loadRecoveryCopies, type RecoveryCopies } from "@repo/auth";
import {
  createDeviceLinkKeys,
  generateRecoveryCode,
  openFromDevice,
  unwrapWithRecoveryCode,
  wrapWithRecoveryCode,
} from "@repo/crypto/unlock";
import type { Route } from "../router";
import {
  accountKeys,
  accountPrivateKey,
  client,
  device,
  PASSWORD,
  presence,
  resetAccount,
  server,
  writesOf,
} from "../testing/account";
import type { Project } from "../types/models";

const noop = () => {};

const HOSTILE = "x\x07\x1b]52;c;ZXZpbA==\x07\x1b[31my\u202ez";
const UNSAFE = /(?![\u200d\u200c\n])[\p{Cc}\p{Cf}\u2028\u2029]/u;

const PROJECTS: Project[] = [
  {
    id: "p1",
    name: "shop",
    status: "owned",
    isOwner: true,
    canManage: true,
    organizationName: null,
  },
  {
    id: "p2",
    name: "billing-api",
    status: "owned",
    isOwner: true,
    canManage: true,
    organizationName: "Acme Inc",
  },
  {
    id: "p3",
    name: "marketing-site",
    status: "shared",
    isOwner: false,
    canManage: false,
    organizationName: null,
  },
  {
    id: "p4",
    name: "data-pipeline",
    status: "restricted",
    isOwner: false,
    canManage: false,
    organizationName: null,
  },
];

// What the mocked hooks answer. Each test sets what it needs.
const account = {
  projects: PROJECTS,
  archivedCount: 0,
  organizations: [] as { id: string; name: string }[],
  isLoading: false,
  proVisible: false,
  grace: null as number | null,
  publicKey: "not-a-key",
  // Null while they load. Most tests are about something else.
  copies: null as RecoveryCopies | null,
  createProject: mock(async (..._args: unknown[]) => ({ status: "success" as const })),
  renameProject: mock(async (..._args: unknown[]) => {}),
  archiveProject: mock(async (..._args: unknown[]) => {}),
  logout: mock(async () => {}),
};

// A change after the first render reaches the page as an answer from the server would.
const watchers = new Set<() => void>();
let version = 0;
function arrive(patch: Partial<typeof account>) {
  Object.assign(account, patch);
  version += 1;
  for (const watcher of watchers) watcher();
}
function useAccount() {
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => version,
  );
  return account;
}

mock.module("../context", () => ({
  useUser: () => ({
    user: { id: "u1", name: "Ada", email: "ada@example.com" },
    isLoading: false,
    hasPro: true,
    planName: "Pro",
  }),
}));

mock.module("../hooks/useProjects", () => ({
  useProjects: () => ({
    archivedCount: useAccount().archivedCount,
    projects: account.projects,
    organizations: account.organizations,
    limits: null,
    isLoading: account.isLoading,
    gracePeriodDaysRemaining: account.grace,
    error: null,
    refetch: noop,
    createProject: account.createProject,
    renameProject: account.renameProject,
    archiveProject: account.archiveProject,
  }),
}));

mock.module("../convex/hooks/useUserKeys", () => ({
  useUserKeys: () => ({
    publicKey: account.publicKey,
    hasKeys: true,
    isLoading: false,
  }),
}));

mock.module("../hooks/useRecoveryCopies", () => ({
  useRecoveryCopies: () => ({ copies: useAccount().copies, failed: false }),
}));

mock.module("../hooks/usePendingDevices", () => ({
  usePendingDevices: () => {
    useAccount();
    return server.links.filter((link) => link.status === "pending");
  },
}));

mock.module("../hooks/useProUpgradeNotice", () => ({
  useProUpgradeNotice: () => ({ visible: useAccount().proVisible, dismiss: noop }),
}));

mock.module("@repo/logger", () => ({
  trackEvent: noop,
  trackError: noop,
  createLogger: () => ({ error: noop, debug: noop, info: noop, warn: noop }),
}));

const { ProtectedApi, setProtectedApi } = await import("../api");
const { Toast } = await import("../components/ui/Toast");
const { AppSessionContext } = await import("../hooks/useAppSession");
const { TaskProvider } = await import("../hooks/useTaskQueue");
const { RouterProvider, useRouter } = await import("../router");
const { HomePage } = await import("./HomePage");

type Setup = Awaited<ReturnType<typeof testRender>>;
type Step = string | ((input: Setup["mockInput"]) => void | Promise<void>);
let current: Setup | null = null;
let route: Route = { name: "home" };

function RouteProbe() {
  route = useRouter().route;
  return null;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  await current?.renderOnce();
}

async function renderHome(width = 100, height = 30) {
  const session = { logout: account.logout, displayName: "Ada", requireUnlock: noop };
  const tree: ReactNode = (
    <TaskProvider>
      <RouterProvider initialRoute={{ name: "home" }}>
        <AppSessionContext.Provider value={session}>
          <HomePage />
          <Toast />
          <RouteProbe />
        </AppSessionContext.Provider>
      </RouterProvider>
    </TaskProvider>
  );
  current = await testRender(tree, { width, height });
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

const ctrl = (key: string) => (input: Setup["mockInput"]) => input.pressKey(key, { ctrl: true });
const enter = (input: Setup["mockInput"]) => input.pressEnter();
// The input parser waits 20 ms to tell a lone escape from the start of a sequence.
const escape = async (input: Setup["mockInput"]) => {
  input.pressEscape();
  await new Promise((resolve) => setTimeout(resolve, 30));
};
const tab = (input: Setup["mockInput"]) => input.pressTab();
const frame = () => current?.captureCharFrame() ?? "";
const lineWith = (text: string) =>
  frame()
    .split("\n")
    .find((line) => line.includes(text)) ?? "";

beforeEach(() => {
  Object.assign(account, {
    projects: PROJECTS,
    archivedCount: 0,
    organizations: [],
    isLoading: false,
    proVisible: false,
    grace: null,
    publicKey: "not-a-key",
    copies: null,
  });
  resetAccount();
  // What a device has on which the person typed the password.
  device.password = PASSWORD;
  setProtectedApi(new ProtectedApi({ client, getJwt: async () => "a.b.c" }));
  account.createProject.mockClear();
  account.renameProject.mockClear();
  account.archiveProject.mockClear();
  account.logout.mockClear();
  route = { name: "home" };
});

// The renderer takes the screen down with it, which React wants inside `act`.
function close() {
  act(() => current?.renderer.destroy());
  current = null;
}

afterEach(close);

describe("HomePage list", () => {
  test("lists the projects and labels only the exceptions", async () => {
    await renderHome();
    expect(lineWith("Projects")).toContain("4");
    expect(lineWith("shop").trim()).toBe("shop");
    expect(lineWith("billing-api")).toContain("Acme Inc");
    expect(lineWith("marketing-site")).toContain("shared");
    expect(lineWith("data-pipeline")).toContain("restricted");
    expect(frame()).not.toContain("owned");
    expect(frame()).toContain("ctrl+p commands");
  });

  test("shows the skeleton in the same frame until the projects are there", async () => {
    account.isLoading = true;
    await renderHome();
    const loading = frame();
    expect(loading).toContain("━━━━");
    expect(loading).not.toContain("shop");
    const headRow = loading.split("\n").findIndex((line) => line.includes("Projects"));

    await act(async () => arrive({ isLoading: false }));
    await settle();
    expect(frame()).toContain("shop");
    expect(frame()).not.toContain("━━━━");
    expect(
      frame()
        .split("\n")
        .findIndex((line) => line.includes("Projects")),
    ).toBe(headRow);
  });

  test("says so in one sentence when there is no project", async () => {
    account.projects = [];
    await renderHome();
    expect(frame()).toContain("No projects yet. Press n to create one.");
  });

  test("says that the projects are archived when all of them are", async () => {
    account.projects = [];
    account.archivedCount = 2;
    await renderHome();
    expect(frame()).toContain("No active projects. Press n to create one.");
  });

  test("gives the logo's rows to the list in a short terminal", async () => {
    await renderHome(80, 18);
    expect(frame()).not.toContain("█▀▀▀█");
    expect(frame().split("\n")[0]).toContain("relic");
    expect(frame()).toContain("shop");
  });

  test("puts the end of Pro in the notice row", async () => {
    account.grace = 1;
    await renderHome();
    expect(frame()).toContain("Extra projects become read-only in 1 day. Press g to renew.");
  });

  test("opens the highlighted project", async () => {
    await renderHome();
    await press("j", enter);
    expect(route).toMatchObject({ name: "project", projectId: "p2", projectName: "billing-api" });
  });

  test("does not open a shared project that its owner's plan restricts", async () => {
    await renderHome();
    await press("jjj", enter);
    expect(route.name).toBe("home");
    expect(frame()).toContain("restricted by the owner's");
  });
});

describe("HomePage filter", () => {
  test("filters in the row of the list's head and clears with esc", async () => {
    await renderHome();
    const headRow = frame()
      .split("\n")
      .findIndex((line) => line.includes("Projects"));

    await press("/", "ac");
    const lines = frame().split("\n");
    expect(lines[headRow]).toContain("/ ac");
    expect(frame()).toContain("billing-api");
    expect(frame()).not.toContain("marketing-site");
    expect(frame()).toContain("esc clear");

    await press(escape);
    expect(frame().split("\n")[headRow]).toContain("Projects");
    expect(frame()).toContain("marketing-site");
  });

  test("keeps the filter after enter and gives the keys back to the list", async () => {
    await renderHome();
    await press("/", "bil", enter);
    expect(frame()).toContain("/ bil");
    expect(frame()).toContain("esc clear filter");
    expect(route.name).toBe("home");

    await press(enter);
    expect(route).toMatchObject({ name: "project", projectId: "p2" });
  });

  test("keeps a filter whose query and enter come in one chunk", async () => {
    await renderHome();
    await press("/", (input) => {
      for (const key of "bil") input.pressKey(key);
      input.pressEnter();
    });
    expect(frame()).toContain("/ bil");
    expect(frame()).toContain("esc clear filter");
    expect(frame()).not.toContain("marketing-site");
  });

  test("leaves the filter alone while a dialog is open over it", async () => {
    await renderHome();
    await press("/", "sh");
    await act(async () => arrive({ proVisible: true }));
    await settle();
    await press("op");
    expect(frame()).toContain("/ sh ");
    expect(frame()).not.toContain("/ shop");
  });

  test("says when nothing matches", async () => {
    await renderHome();
    await press("/", "zzz");
    expect(frame()).toContain('No project matches "zzz".');
  });
});

test("HomePage draws nothing the terminal would act on", async () => {
  account.publicKey = (await createUserKeys("Tr0ub4dor&3")).publicKey;
  account.projects = [{ ...PROJECTS[0]!, name: HOSTILE, organizationName: HOSTILE }];
  account.organizations = [{ id: "o1", name: HOSTILE }];
  await renderHome();
  const safe = () => {
    expect(frame()).toContain("x??]52;c;");
    expect(UNSAFE.test(frame())).toBe(false);
  };
  safe();
  for (const steps of [["n", tab], ["u"], ["d"]] satisfies Step[][]) {
    await press(...steps);
    safe();
    await press(escape);
  }
});

describe("HomePage commands", () => {
  for (const [name, open] of [
    ["ctrl+p", ctrl("p")],
    ["ctrl+k", ctrl("k")],
    ["?", "?"],
  ] as const) {
    test(`opens the palette with ${name} and closes it with esc`, async () => {
      await renderHome();
      await press(open);
      expect(frame()).toContain("Commands");
      expect(frame()).toContain("Switch theme");
      expect(lineWith("Log out")).toContain("ctrl+l");
      await press(escape);
      expect(frame()).not.toContain("Switch theme");
    });
  }

  test("the palette opens the theme list in its own place", async () => {
    await renderHome();
    await press(ctrl("p"), "theme", enter);
    expect(frame()).toContain("Theme");
    expect(frame()).toContain("Relic");
    expect(frame()).not.toContain("Commands");
  });

  test("the palette runs what a key would", async () => {
    await renderHome();
    await press(ctrl("p"), "archive", enter);
    expect(frame()).toContain('Archive "shop"?');
  });
});

describe("HomePage dialogs", () => {
  test("creates a project where tab says", async () => {
    account.publicKey = (await createUserKeys("Tr0ub4dor&3")).publicKey;
    account.organizations = [{ id: "o1", name: "Acme Inc" }];
    await renderHome();
    await press("n");
    expect(frame()).toContain("New project");
    expect(frame()).toContain("In your personal projects");

    await press(tab);
    expect(frame()).toContain("In Acme Inc");

    await press("docs", enter);
    await until(() => frame().includes('Project "docs" created'));
    expect(account.createProject).toHaveBeenCalledTimes(1);
    const [name, encryptedProjectKey, confirmPayment, organizationId] =
      account.createProject.mock.calls[0] ?? [];
    expect(name).toBe("docs");
    expect(typeof encryptedProjectKey).toBe("string");
    expect(confirmPayment).toBe(false);
    expect(organizationId).toBe("o1");
    expect(frame()).not.toContain("New project");
    expect(frame()).toContain('Project "docs" created');
  });

  test("keeps the name in the dialog and says why it was refused", async () => {
    account.publicKey = (await createUserKeys("Tr0ub4dor&3")).publicKey;
    account.createProject.mockImplementationOnce(async () => {
      throw new Error("A project with this name already exists");
    });
    await renderHome();
    await press("n", "shop", enter);
    // The key of the project is made first, which takes a while on a busy machine.
    await until(() => lineWith("A project with this name already exists") !== "");
    expect(frame()).toContain("New project");
    expect(lineWith("A project with this name already exists")).not.toBe("");
    expect(frame()).toContain(" shop");
    // The reason is under the field, so the toast does not repeat it.
    expect(frame()).not.toContain("╭");
  });

  test("renames from a dialog that starts with the name", async () => {
    await renderHome();
    await press("u");
    expect(frame()).toContain("Rename project");
    await press("-eu", enter);
    expect(account.renameProject).toHaveBeenCalledWith("p1", "shop-eu");
    expect(frame()).not.toContain("Rename project");
    expect(frame()).toContain('Project renamed to "shop-eu"');
  });

  test("asks before archiving, and n keeps the project", async () => {
    await renderHome();
    await press("d");
    expect(frame()).toContain('Archive "shop"?');
    await press("n");
    expect(frame()).not.toContain('Archive "shop"?');
    expect(account.archiveProject).not.toHaveBeenCalled();

    await press("d", "y");
    expect(account.archiveProject).toHaveBeenCalledWith("p1");
    expect(frame()).toContain('"shop" archived');
  });

  test("says who can rename a project instead of opening the dialog", async () => {
    await renderHome();
    await press("jj", "u");
    expect(frame()).not.toContain("Rename project");
    expect(frame()).toContain("Only the project owner or an organization admin");
  });

  test("asks before logging out", async () => {
    await renderHome();
    await press(ctrl("l"));
    expect(frame()).toContain("Log out?");
    expect(frame()).toContain("removed from");
    expect(account.logout).not.toHaveBeenCalled();
    await press("y");
    expect(account.logout).toHaveBeenCalledTimes(1);
    expect(frame()).not.toContain("Log out?");
  });

  test("changes the password in one dialog that lists what a password needs", async () => {
    await renderHome();
    await press("p");
    expect(frame()).toContain("Change master password");
    expect(frame()).toContain("Current password");
    expect(frame()).toContain("Confirm password");
    expect(frame()).toContain("At least 8 characters");
    // The keys go to the fields, not to the list behind the dialog.
    await press("q", escape);
    expect(frame()).not.toContain("Change master password");
    expect(frame()).toContain("shop");
  });
});

/** Waits for work that takes real time, such as deriving a key from a password. */
async function until(done: () => boolean, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!done() && Date.now() < end) await settle();
}

/** What the live query would bring after a change on the server. */
async function refresh() {
  const backend = { listCopies: async () => server.copies };
  const copies = await loadRecoveryCopies(backend, accountKeys.publicKey);
  await act(async () => arrive({ copies }));
  await settle();
}

const shownCode = () =>
  (frame().match(/[0-9A-Z]{4} - [0-9A-Z]{4} - [0-9A-Z]{4} - [0-9A-Z]{4}/g) ?? [])
    .join(" - ")
    .replaceAll(" ", "");

async function typeGroups(code: string) {
  for (const [, group] of frame().matchAll(/Group ([1-8])/g)) {
    await press(code.split("-")[Number(group) - 1]!, enter);
  }
}

async function addRecoveryCode(): Promise<string> {
  const code = await generateRecoveryCode();
  const copy = await wrapWithRecoveryCode(accountPrivateKey, accountKeys.publicKey, code);
  server.copies = [{ ...copy, id: "c1", kind: "recovery_code", createdAt: Date.now() }];
  return code;
}

describe("HomePage recovery code", () => {
  test("says that there is none, and makes one", async () => {
    await renderHome();
    await refresh();
    expect(frame()).toContain("No recovery code: a lost password means lost secrets.");
    await press("r");
    expect(lineWith("Recovery code")).toContain("none");
    await press(enter);
    await until(() => shownCode() !== "");
    const code = shownCode();
    expect(server.copies).toEqual([]);
    await press(enter);
    await typeGroups(code);
    await until(() => server.copies.length > 0);
    await unwrapWithRecoveryCode(server.copies[0]!, accountKeys.publicKey, code);
    await refresh();
    expect(frame()).not.toContain("No recovery code");
  });

  test("replaces the password too when the first code stands in for it", async () => {
    device.password = await addRecoveryCode();
    device.privateKey = accountPrivateKey;
    server.keys = { ...accountKeys, salt: server.copies[0]!.salt };
    await renderHome();
    await refresh();
    await press("r", "j", enter);
    await until(() => shownCode() !== "");
    const code = shownCode();
    await press(enter);
    await typeGroups(code);
    await until(() => writesOf("unlockMethod:saveRecoveryCode").length > 0);
    expect(writesOf("userKey:updatePassword")).toMatchObject([
      { resetWith: "device", newSalt: server.copies[0]!.salt },
    ]);
    expect(device.password).toBeNull();
    await unwrapWithRecoveryCode(server.copies[0]!, accountKeys.publicKey, code);
  });

  test("a passkey that opens the secrets is a way back too, so nothing is said", async () => {
    await renderHome();
    await act(async () => arrive({ copies: { recoveryCode: null, passkeys: 2 } }));
    await settle();
    expect(frame()).not.toContain("No recovery code");
    await press("r");
    expect(lineWith("Passkeys")).toContain("2");
  });

  test("checks a saved code without using it up", async () => {
    const code = await addRecoveryCode();
    await renderHome();
    await refresh();
    await press("r", enter);
    expect(frame()).toContain("Check a saved code");
    await press(await generateRecoveryCode(), enter);
    await until(() => frame().includes("This is not your current recovery code."));
    await press(ctrl("u"), code, enter);
    await until(() => frame().includes("This is your current recovery code."));
    expect(server.writes).toEqual([]);
  });

  test("an older code stays valid when the new one is not confirmed", async () => {
    const old = await addRecoveryCode();
    await renderHome();
    await refresh();
    await press("r", "j", enter);
    await until(() => shownCode() !== "");
    expect(shownCode()).not.toBe(old);
    expect(frame()).toContain("Your current code works until you confirm this one.");
    // Out of the confirmation, out of the new code, out of the dialog.
    await press(enter, escape, escape, escape);
    expect(frame()).not.toContain("Recovery code");
    expect(server.writes).toEqual([]);
    await unwrapWithRecoveryCode(server.copies[0]!, accountKeys.publicKey, old);
  });
});

describe("HomePage without the login password", () => {
  beforeEach(() => {
    presence.answer = "refused";
  });

  test("shows no recovery code", async () => {
    await renderHome();
    await refresh();
    await press("r", enter);
    await until(() => frame().includes("login password wasn't confirmed"));
    expect(frame()).toContain("login password wasn't confirmed");
    expect(shownCode()).toBe("");
    expect(presence.asked).toBe(1);
  });

  test("sets no new master password", async () => {
    await renderHome();
    await press("p", ctrl("r"), "C0rrect-horse", tab, "C0rrect-horse", enter);
    await until(() => frame().includes("Could not change the password"));
    expect(presence.asked).toBe(1);
    expect(server.writes).toEqual([]);
  });

  test("asks nothing when the current master password is typed", async () => {
    await renderHome();
    await press("p", PASSWORD, tab, "C0rrect-horse", tab, "C0rrect-horse", enter);
    await until(() => device.password === "C0rrect-horse");
    expect(presence.asked).toBe(0);
  });
});

describe("HomePage removing the recovery code", () => {
  test("asks first, then removes the code that was shown", async () => {
    await addRecoveryCode();
    await renderHome();
    await refresh();
    await press("r", "jj", enter);
    expect(frame()).toContain("Remove the recovery code?");
    await press("n");
    expect(server.writes).toEqual([]);
    await press(enter, "y");
    await until(() => frame().includes("Recovery code removed"));
    expect(writesOf("unlockMethod:remove")).toEqual([{ id: "c1" }]);
    expect(server.copies).toEqual([]);
  });

  test("keeps the code of an account that has no master password", async () => {
    await addRecoveryCode();
    server.keys = { ...accountKeys, salt: server.copies[0]!.salt };
    await renderHome();
    await refresh();
    await press("r", "jj", enter, "y");
    await until(() => frame().includes("has no master password"));
    expect(frame()).toContain("has no master password");
    expect(server.writes).toEqual([]);
  });
});

describe("HomePage master password", () => {
  const NEW_PASSWORD = "C0rrect-horse";

  test("changes with the current password", async () => {
    await renderHome();
    await press("p", "wrong", tab, NEW_PASSWORD, tab, NEW_PASSWORD, enter);
    await until(() => frame().includes("Incorrect password"));
    expect(server.writes).toEqual([]);

    await press((input) => input.pressTab(), ctrl("u"), PASSWORD, enter);
    await until(() => device.password === NEW_PASSWORD);
    const [change] = writesOf("userKey:updatePassword");
    expect(change).toMatchObject({ publicKey: accountKeys.publicKey });
    expect(change).not.toHaveProperty("resetWith");
  });

  test("sets a new one without the old one when it is forgotten", async () => {
    await renderHome();
    await press("p", ctrl("r"));
    expect(frame()).toContain("Set a new master password");
    expect(frame()).not.toContain("Current password");
    await press(NEW_PASSWORD, tab, NEW_PASSWORD, enter);
    await until(() => device.password === NEW_PASSWORD);
    expect(writesOf("userKey:updatePassword")).toMatchObject([{ resetWith: "device" }]);
  });

  test("does not ask a device for a password that it never had", async () => {
    Object.assign(device, { password: null, privateKey: accountPrivateKey });
    await renderHome();
    await press("p");
    expect(frame()).toContain("Set a new master password");
    await press(NEW_PASSWORD, tab, NEW_PASSWORD, enter);
    await until(() => device.password === NEW_PASSWORD);
    expect(writesOf("userKey:updatePassword")).toMatchObject([{ resetWith: "device" }]);
  });
});

describe("HomePage devices", () => {
  async function addRequest(deviceName: string) {
    const keys = await createDeviceLinkKeys(accountKeys.publicKey);
    const now = Date.now();
    server.links.push({
      id: `link-${server.links.length}`,
      deviceName,
      publicKey: keys.publicKey,
      createdAt: now,
      expiresAt: now + 600_000,
      status: "pending",
    });
    return keys;
  }

  test("says that a device waits, and unlocks the one whose code is typed", async () => {
    await renderHome();
    await addRequest("a stranger");
    const keys = await addRequest("ada-laptop");
    await act(async () => arrive({}));
    await settle();
    expect(frame()).toContain("A device is waiting for your approval. Press a to answer it.");

    await press("a", "AAAA-BBBB-CCCC", enter);
    await until(() => frame().includes("No waiting device has this code."));
    await press(ctrl("u"), keys.code.toLowerCase(), enter);
    await until(() => frame().includes("ada-laptop"));
    await until(() => frame().includes('Unlock "ada-laptop"?'));
    expect(frame()).toContain("Approve it only if you started this");
    expect(server.writes).toEqual([]);

    await press("y");
    await until(() => server.writes.length > 0);
    const [approval] = writesOf("deviceLink:approve");
    expect(approval.id).toBe("link-1");
    await openFromDevice(approval.sealedPrivateKey, accountKeys.publicKey, keys);
    expect(JSON.stringify(server.writes)).not.toContain(keys.code);
    await until(() => !frame().includes("Unlock"));
  });

  test("sends nothing without the login password", async () => {
    presence.answer = "refused";
    const keys = await addRequest("ada-laptop");
    await renderHome();
    await press("a", keys.code, enter);
    await until(() => frame().includes('Unlock "ada-laptop"?'));
    await press("y");
    await until(() => frame().includes("login password wasn't confirmed"));
    expect(presence.asked).toBe(1);
    expect(server.writes).toEqual([]);
  });

  test("sends nothing to a request whose key was swapped after the match", async () => {
    const keys = await addRequest("ada-laptop");
    await renderHome();
    await press("a", keys.code, enter);
    await until(() => frame().includes('Unlock "ada-laptop"?'));
    const swapped = await createDeviceLinkKeys(accountKeys.publicKey);
    server.links[0]!.publicKey = swapped.publicKey;
    await act(async () => arrive({}));
    await settle();
    await press("y");
    await until(() => frame().includes("No waiting device has this code."));
    expect(server.writes).toEqual([]);
  });

  test("denies the highlighted request without a code", async () => {
    await addRequest("a stranger");
    await renderHome();
    await press("a", ctrl("x"));
    await until(() => server.writes.length > 0);
    expect(server.links[0]!.status).toBe("denied");
  });

  test("goes back when the request ends while the question is open", async () => {
    const keys = await addRequest(HOSTILE);
    await renderHome();
    await press("a");
    expect(UNSAFE.test(frame())).toBe(false);
    await press(keys.code, enter);
    await until(() => frame().includes("Unlock"));
    expect(UNSAFE.test(frame())).toBe(false);
    server.links = [];
    await act(async () => arrive({}));
    await settle();
    expect(frame()).toContain("That request is no longer waiting.");
    await press("y");
    expect(server.writes).toEqual([]);
  });
});
