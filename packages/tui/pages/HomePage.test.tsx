/** @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { createUserKeys } from "@repo/crypto";
import { act, type ReactNode, useSyncExternalStore } from "react";
import type { Route } from "../router";
import type { Project } from "../types/models";

const noop = () => {};
const asyncNoop = async () => {};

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
    encryptedPrivateKey: "encrypted",
    salt: "salt",
    updatePassword: asyncNoop,
  }),
}));

mock.module("../hooks/useProUpgradeNotice", () => ({
  useProUpgradeNotice: () => ({ visible: useAccount().proVisible, dismiss: noop }),
}));

mock.module("@repo/logger", () => ({
  trackEvent: noop,
  trackError: noop,
  createLogger: () => ({ error: noop, debug: noop, info: noop, warn: noop }),
}));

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
  });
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
    expect(frame()).toContain("Change password");
    expect(frame()).toContain("Current password");
    expect(frame()).toContain("Confirm password");
    expect(frame()).toContain("At least 8 characters");
    // The keys go to the fields, not to the list behind the dialog.
    await press("q", escape);
    expect(frame()).not.toContain("Change password");
    expect(frame()).toContain("shop");
  });
});
