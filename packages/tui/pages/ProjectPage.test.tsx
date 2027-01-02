/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { CliRenderer } from "@opentui/core";
import { testRender } from "@opentui/react/test-utils";
import { act, useCallback, useState } from "react";
import { getProtectedApi } from "../api";
import { projectCommands, projectHints } from "../components/project/commands";
import { projectNotice } from "../components/project/notices";
import { ProjectScreen, type ProjectScreenProps } from "../components/project/ProjectScreen";
import {
  environmentRow,
  itemRow,
  keyColumnWidth,
  MASKED_VALUE,
  rightColumns,
} from "../components/project/rows";
import { Toast } from "../components/ui/Toast";
import { useSecrets } from "../hooks/useSecrets";
import { TaskProvider } from "../hooks/useTaskQueue";
import type { EnvironmentData } from "../types/api";
import type { Secret } from "../types/models";
import { buildProjectItems, type ProjectItem } from "../utils/projectItems";

const noop = () => {};
mock.module("@repo/logger", () => ({
  trackEvent: noop,
  trackError: noop,
  createLogger: () => ({ error: noop, debug: noop, info: noop, warn: noop }),
}));

const HOSTILE = "x\x07\x1b]52;c;ZXZpbA==\x07\x1b[31my\u202ez";
const UNSAFE = /(?![\u200d\u200c\n])[\p{Cc}\p{Cf}\u2028\u2029]/u;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();

const environments = [
  { id: "e1", name: "development" },
  { id: "e2", name: "staging", rotateEveryDays: 90 },
  { id: "e3", name: "production", rotateEveryDays: 30 },
];
const folders = [
  { id: "f1", name: "database", environmentId: "e3" },
  { id: "f2", name: "payments", environmentId: "e3" },
];

function secret(
  id: string,
  key: string,
  environmentId: string,
  ageDays: number,
  extra: Partial<Secret> = {},
): Secret {
  return {
    id,
    key,
    environmentId,
    type: "string",
    scope: "server",
    encryptedValue: "ciphertext",
    valueChangedAt: NOW - ageDays * DAY_MS,
    ...extra,
  };
}

const secrets = [
  secret("s1", "DATABASE_URL", "e3", 12),
  secret("s2", "REDIS_URL", "e3", 80),
  secret("s3", "SESSION_SECRET", "e3", 3),
  secret("s4", "MAX_UPLOAD_MB", "e3", 20, { type: "number" }),
  secret("s5", "FEATURE_NEW_CHECKOUT", "e3", 27, { type: "boolean" }),
  secret("s6", "PG_PASSWORD", "e3", 5, { folderId: "f1" }),
  secret("d1", "DEBUG", "e1", 2, { type: "boolean" }),
];

const VALUES: Record<string, string> = {
  s1: "postgres://shop@db.internal/shop",
  s2: "redis://cache.internal:6379",
  s3: "b7c1f0e94a",
  s4: "25",
  s5: "true",
  s6: "pg-pass",
  d1: "true",
};

type Data = ProjectScreenProps["data"];
type Calls = Record<string, unknown[][]>;

function Harness({
  calls,
  overrides = {},
  props = {},
}: {
  calls: Calls;
  overrides?: Record<string, unknown>;
  props?: Partial<ProjectScreenProps>;
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const record = useCallback(
    (name: string) =>
      async (...args: unknown[]) => {
        (calls[name] ??= []).push(args);
      },
    [calls],
  );
  const loadEnvironment = useCallback(
    async (id: string) => {
      (calls.loadEnvironment ??= []).push([id]);
      setLoaded(id);
    },
    [calls],
  );
  const decryptSecrets = useCallback(
    async (list: Secret[]) => new Map(list.map((item) => [item.id, VALUES[item.id] ?? ""])),
    [],
  );

  const data = {
    project: {
      id: "p1",
      name: "shop",
      ownerId: "u1",
      canEdit: true,
      canManage: true,
      organizationId: null,
      organizationName: null,
      isArchived: false,
    },
    isOwner: true,
    canEdit: true,
    canManage: true,
    liveStatus: "owned",
    projectKey: null,
    environments,
    environmentsError: null,
    isLoadingEnvs: false,
    folders,
    secrets,
    loadedEnvironmentId: loaded,
    secretsError: null,
    sharedUsers: [],
    shareLimits: null,
    loadEnvironment,
    decryptSecrets,
    createEnv: record("createEnv"),
    updateEnv: record("updateEnv"),
    removeEnv: record("removeEnv"),
    setEnvRotationPolicy: record("setEnvRotationPolicy"),
    createFolder: record("createFolder"),
    updateFolder: record("updateFolder"),
    deleteFolder: record("deleteFolder"),
    updateSecretBulk: record("updateSecretBulk"),
    deleteSecret: record("deleteSecret"),
    setSecretRotationPolicy: record("setSecretRotationPolicy"),
    shareProject: record("shareProject"),
    revokeShare: record("revokeShare"),
    revokeShareWithRotation: record("revokeShareWithRotation"),
    completePendingRotation: record("completePendingRotation"),
    pendingRotation: null,
    pendingGrant: null,
    setShareRole: record("setShareRole"),
    grantAccess: record("grantAccess"),
    refetchProject: () => {},
    reloadProjectKey: () => {},
    ...overrides,
  } as unknown as Data;

  return (
    <TaskProvider>
      <ProjectScreen
        projectName="shop"
        projectStatus="owned"
        data={data}
        canWrite
        proNotice={{ visible: false, dismiss: () => {} }}
        unlock={{
          isPromptVisible: false,
          isVerifying: false,
          error: null,
          requireUnlock: (action) => action(),
          verify: async () => {},
          cancel: () => {},
        }}
        onLeave={() => (calls.onLeave ??= []).push([])}
        {...props}
      />
      <Toast />
    </TaskProvider>
  );
}

/** The screen with the loading of environments the app has. The test answers each request. */
function LoadingHarness({ calls, overrides, props }: Parameters<typeof Harness>[0]) {
  const live = useSecrets(null, null, noop);
  return (
    <Harness
      calls={calls}
      overrides={{
        folders: live.folders,
        secrets: live.secrets,
        loadedEnvironmentId: live.loadedEnvironmentId,
        isLoadingSecrets: live.isLoading,
        secretsError: live.error,
        loadEnvironment: live.loadEnvironment,
        ...overrides,
      }}
      props={props}
    />
  );
}

type Setup = Awaited<ReturnType<typeof testRender>>;
let current: Setup | null = null;

afterEach(() => {
  act(() => current?.renderer.destroy());
  current = null;
});

/** How long a test waits for the preview of the highlighted environment. */
const PREVIEW_WAIT_MS = 220;

async function open(
  options: {
    overrides?: Record<string, unknown>;
    props?: Partial<ProjectScreenProps>;
    width?: number;
    height?: number;
    harness?: typeof Harness;
  } = {},
) {
  const calls: Calls = {};
  const Screen = options.harness ?? Harness;
  const setup = await testRender(
    <Screen calls={calls} overrides={options.overrides} props={options.props} />,
    { width: options.width ?? 120, height: options.height ?? 32 },
  );
  current = setup;

  const settle = async (ms = 20) => {
    await act(() => Bun.sleep(ms));
    await setup.renderOnce();
  };
  const input = async (send: () => void, ms?: number) => {
    await act(async () => send());
    await settle(ms);
  };
  const screen = {
    calls,
    settle,
    frame: () => setup.captureCharFrame(),
    /** How many components listen to the size of the terminal. */
    listeners: () => setup.renderer.listenerCount("resize"),
    press: (key: string, modifiers?: { ctrl?: boolean; shift?: boolean }) =>
      input(() => setup.mockInput.pressKey(key, modifiers)),
    /** Keys of one chunk: React does not render between them. */
    chunk: (text: string, end?: "enter") =>
      input(() => {
        for (const character of text) setup.mockInput.pressKey(character);
        if (end) setup.mockInput.pressEnter();
      }),
    resize: (width: number, height: number) => input(() => setup.resize(width, height)),
    enter: () => input(() => setup.mockInput.pressEnter()),
    escape: () => input(() => setup.mockInput.pressEscape()),
    type: async (text: string) => {
      for (const character of text) await input(() => setup.mockInput.pressKey(character), 5);
    },
    /** Moves the highlight to "production" and waits for its preview. */
    toProduction: async () => {
      await screen.press("j");
      await screen.press("j");
      await settle(PREVIEW_WAIT_MS);
    },
  };
  await settle();
  return screen;
}

describe("ProjectScreen", () => {
  test("previews the environment under the highlight beside the list of environments", async () => {
    const screen = await open();
    let frame = screen.frame();
    expect(frame).toContain("relic / shop");
    expect(frame).toContain("Environments");
    expect(frame).toContain("staging");
    expect(frame).toContain("90d");
    // The first environment is loaded at once.
    expect(frame).toContain("DEBUG");
    expect(frame).toContain("0 folders · 1 secret");

    await screen.toProduction();
    frame = screen.frame();
    expect(frame).toContain("2 folders · 5 secrets");
    expect(frame).toContain("database/");
    expect(frame).toContain("1 secret");
    expect(frame).toContain("DATABASE_URL");
    expect(frame).not.toContain("relic / shop / production");
    // The highlight passed over "staging" without resting on it.
    expect(screen.calls.loadEnvironment).toEqual([["e1"], ["e3"]]);
  });

  test("moves the focus into an environment, into a folder and back out", async () => {
    const screen = await open();
    await screen.toProduction();
    expect(screen.frame()).toContain("enter open");

    await screen.enter();
    expect(screen.frame()).toContain("relic / shop / production");
    expect(screen.frame()).toContain("enter open");

    await screen.enter();
    let frame = screen.frame();
    expect(frame).toContain("relic / shop / production / database");
    expect(frame).toContain("PG_PASSWORD");
    expect(frame).not.toContain("DATABASE_URL");
    expect(frame).toContain("e edit");

    await screen.escape();
    frame = screen.frame();
    expect(frame).toContain("DATABASE_URL");
    expect(frame).not.toContain("production / database");

    await screen.escape();
    expect(screen.frame()).not.toContain("relic / shop / production");
    expect(screen.calls.onLeave).toBeUndefined();

    await screen.escape();
    expect(screen.calls.onLeave).toHaveLength(1);
  });

  test("masks values until they are shown and drops them when the focus leaves", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();
    expect(screen.frame()).toContain(MASKED_VALUE);
    expect(screen.frame()).not.toContain("postgres://");
    expect(screen.frame()).toContain("v show values");

    await screen.press("v");
    expect(screen.frame()).toContain("postgres://shop@db.internal/shop");
    expect(screen.frame()).toContain("v hide values");

    await screen.escape();
    expect(screen.frame()).not.toContain("postgres://");
    expect(screen.frame()).toContain(MASKED_VALUE);

    await screen.enter();
    expect(screen.frame()).not.toContain("postgres://");
  });

  test("marks only what needs attention", async () => {
    const screen = await open();
    await screen.toProduction();
    const frame = screen.frame();
    const line = (key: string) => frame.split("\n").find((text) => text.includes(key)) ?? "";

    expect(line("REDIS_URL")).toContain("overdue");
    expect(line("REDIS_URL")).toContain("80d");
    expect(line("FEATURE_NEW_CHECKOUT")).toContain("due soon");
    expect(line("FEATURE_NEW_CHECKOUT")).toContain("boolean");
    expect(line("MAX_UPLOAD_MB")).toContain("number");
    expect(line("DATABASE_URL")).not.toContain("overdue");
    expect(frame).not.toContain("string");
    expect(frame).not.toContain("[*]");
  });

  test("says that an environment is empty, and how to fill it once the focus is in it", async () => {
    const screen = await open();
    await screen.press("j");
    await screen.settle(PREVIEW_WAIT_MS);
    expect(screen.frame()).toContain("0 folders · 0 secrets");
    expect(screen.frame()).toContain("No folders or secrets yet.");
    expect(screen.frame()).not.toContain("Press e to add secrets.");

    await screen.enter();
    expect(screen.frame()).toContain("No folders or secrets yet. Press e to add secrets.");
  });

  test("filters the list that has the focus", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();

    await screen.press("/");
    await screen.type("url");
    let frame = screen.frame();
    expect(frame).toContain("/ url");
    expect(frame).toContain("DATABASE_URL");
    expect(frame).toContain("REDIS_URL");
    expect(frame).not.toContain("SESSION_SECRET");
    expect(frame).not.toContain("database/");
    expect(frame).toContain("esc clear");

    // Enter keeps the filter and gives the keys back to the list.
    await screen.enter();
    expect(screen.frame()).toContain("esc clear filter");
    await screen.press("d");
    expect(screen.frame()).toMatch(/Delete (DATABASE|REDIS)_URL\?/);
    await screen.press("n");

    await screen.escape();
    frame = screen.frame();
    expect(frame).toContain("SESSION_SECRET");
    expect(frame).toContain("relic / shop / production");
  });

  test("opens the commands with ctrl+p and runs the one that is picked", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();

    await screen.press("p", { ctrl: true });
    let frame = screen.frame();
    expect(frame).toContain("Commands");
    expect(frame).toContain("Edit secrets");
    expect(frame).toContain("Switch theme");
    expect(frame).toContain("Manage collaborators");

    await screen.type("new");
    await screen.enter();
    frame = screen.frame();
    expect(frame).not.toContain("Commands");
    expect(frame).toContain("New folder");
    expect(frame).toContain("enter create");
  });

  test("keeps a refused name in its dialog and closes once it is saved", async () => {
    let refuse = true;
    const created: string[] = [];
    const screen = await open({
      overrides: {
        createEnv: async (name: string) => {
          if (refuse) throw new Error("An environment with this name exists");
          created.push(name);
        },
      },
    });

    await screen.press("n");
    expect(screen.frame()).toContain("New environment");
    await screen.type("qa");
    await screen.enter();
    let frame = screen.frame();
    expect(frame).toContain("New environment");
    expect(frame).toContain("An environment with this name exists");

    refuse = false;
    await screen.enter();
    frame = screen.frame();
    expect(created).toEqual(["qa"]);
    expect(frame).not.toContain("New environment");
    expect(frame).toContain('Environment "qa" created');
  });

  test("asks before it deletes", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();
    await screen.press("j");
    await screen.press("j");

    await screen.press("d");
    expect(screen.frame()).toContain("Delete DATABASE_URL?");
    expect(screen.frame()).toContain("y delete");
    await screen.press("n");
    expect(screen.frame()).not.toContain("Delete DATABASE_URL?");
    expect(screen.calls.deleteSecret).toBeUndefined();

    await screen.press("d");
    await screen.press("y");
    expect(screen.calls.deleteSecret).toEqual([["s1"]]);
    expect(screen.frame()).not.toContain("Delete DATABASE_URL?");
    expect(screen.frame()).toContain('Secret "DATABASE_URL" deleted');
  });

  test("sets a rotation policy in a dialog that checks the number", async () => {
    const screen = await open();
    await screen.toProduction();

    await screen.press("r");
    expect(screen.frame()).toContain("Rotation policy for production");
    expect(screen.frame()).toContain("0 clears the policy");

    await screen.type("9");
    await screen.enter();
    expect(screen.calls.setEnvRotationPolicy).toEqual([["e3", 309]]);
    expect(screen.frame()).not.toContain("Rotation policy for production");
  });

  test("shows the two lists side by side from 100 columns", async () => {
    // Beside the sidebar a shown value would keep only a few cells in the default 80 columns.
    const narrow = await open({ width: 99, height: 24 });
    await narrow.toProduction();
    expect(narrow.frame()).toContain("Environments");
    expect(narrow.frame()).not.toContain("DATABASE_URL");
    act(() => current?.renderer.destroy());

    const wide = await open({ width: 100, height: 24 });
    await wide.toProduction();
    expect(wide.frame()).toContain("Environments");
    expect(wide.frame()).toContain("DATABASE_URL");
  });

  test("shows one list at a time in a narrow terminal", async () => {
    const screen = await open({ width: 60, height: 20 });
    await screen.toProduction();
    expect(screen.frame()).toContain("Environments");
    expect(screen.frame()).not.toContain("DATABASE_URL");

    await screen.enter();
    expect(screen.frame()).toContain("DATABASE_URL");
    expect(screen.frame()).not.toContain("Environments");
  });

  test("says in one row what waits for this person", async () => {
    const screen = await open({
      overrides: {
        pendingGrant: {
          projectId: "p1",
          keyVersion: 1,
          members: [
            { userId: "u2", email: "ada@example.com", name: "Ada", publicKey: "key" },
            { userId: "u3", email: "bo@example.com", name: "Bo", publicKey: "key" },
            { userId: "u4", email: "cy@example.com", name: "Cy", publicKey: null },
          ],
        },
      },
    });
    expect(screen.frame()).toContain("2 members are waiting for access. Press a to approve them.");
  });

  test("gives the waiting members access after a yes, in a dialog that is only mounted while open", async () => {
    const waiting = [
      { userId: "u2", email: "ada@example.com", name: "Ada", publicKey: "key" },
      { userId: "u3", email: "bo@example.com", name: "Bo", publicKey: "key" },
    ];
    const screen = await open({
      overrides: { pendingGrant: { projectId: "p1", keyVersion: 4, members: waiting } },
    });
    // NOTE: Every dialog listens to the size of the terminal, and Node writes a warning over the
    // screen at more than ten listeners. So the dialogs that are closed must not be mounted.
    const atRest = screen.listeners();
    expect(atRest).toBeLessThanOrEqual(4);

    await screen.press("a");
    expect(screen.frame()).toContain("Give 2 members access to shop?");
    expect(screen.frame()).toContain("ada@example.com");
    expect(screen.listeners()).toBeGreaterThan(atRest);

    await screen.press("n");
    expect(screen.frame()).not.toContain("ada@example.com");
    expect(screen.listeners()).toBe(atRest);
    expect(screen.calls.grantAccess).toBeUndefined();

    await screen.press("a");
    await screen.press("y");
    expect(screen.calls.grantAccess).toEqual([[4, waiting]]);
    expect(screen.frame()).not.toContain("ada@example.com");
    expect(screen.frame()).toContain("Gave access to 2 members");
  });

  test("refuses changes to a restricted project and says why", async () => {
    const screen = await open({ overrides: { liveStatus: "restricted", isOwner: false } });
    const frame = screen.frame();
    expect(frame).toContain("restricted");
    expect(frame).toContain("Restricted by the owner's plan. Values are read-only.");

    await screen.press("n");
    expect(screen.frame()).not.toContain("New environment");
    expect(screen.frame()).toContain("This project is read-only while it's restricted");
  });

  test("completes a pending key rotation with R", async () => {
    const screen = await open({ overrides: { pendingRotation: { id: "r1", projectId: "p1" } } });
    expect(screen.frame()).toContain("A key rotation is pending. Press R to complete it.");

    await screen.press("r", { shift: true });
    expect(screen.calls.completePendingRotation).toEqual([["r1"]]);
    expect(screen.frame()).toContain("Project key rotated");
    expect(screen.frame()).not.toContain("Rotation policy for");
  });

  test("does not ask for what a restricted project cannot finish without its key", async () => {
    const screen = await open({
      overrides: {
        liveStatus: "restricted",
        pendingRotation: { id: "r1", projectId: "p1" },
        pendingGrant: {
          projectId: "p1",
          keyVersion: 1,
          members: [{ userId: "u2", email: "ada@example.com", name: "Ada", publicKey: "key" }],
        },
      },
    });

    await screen.press("a");
    expect(screen.frame()).not.toContain("ada@example.com");
    expect(screen.frame()).toContain("This project is read-only while it's restricted");

    await screen.press("r", { shift: true });
    expect(screen.calls.completePendingRotation).toBeUndefined();
  });

  test("asks for the password in a dialog before values are shown", async () => {
    const screen = await open({
      props: {
        unlock: {
          isPromptVisible: true,
          isVerifying: false,
          error: "Incorrect password",
          requireUnlock: () => {},
          verify: async () => {},
          cancel: () => {},
        },
      },
    });
    await screen.type("hunter2");
    const frame = screen.frame();
    expect(frame).toContain("Enter your password");
    expect(frame).toContain("Incorrect password");
    expect(frame).toContain("•••••••");
    expect(frame).not.toContain("hunter2");
  });

  test("loads as one skeleton until the environments are there", async () => {
    const screen = await open({ overrides: { isLoadingEnvs: true, environments: [] } });
    const frame = screen.frame();
    expect(frame).toContain("Environments");
    expect(frame).toContain("━━━━");
    expect(frame).not.toContain("No environments");
  });

  test("keeps a filter whose query and enter come in one chunk", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();
    await screen.press("/");
    await screen.chunk("url", "enter");
    expect(screen.frame()).toContain("/ url");
    expect(screen.frame()).toContain("esc clear filter");
    expect(screen.frame()).not.toContain("SESSION_SECRET");
  });

  test("leaves the filter alone while a dialog is open over it", async () => {
    let show = noop;
    function WithNotice(options: Parameters<typeof Harness>[0]) {
      const [visible, setVisible] = useState(false);
      show = () => setVisible(true);
      return <Harness {...options} props={{ proNotice: { visible, dismiss: noop } }} />;
    }
    const screen = await open({ harness: WithNotice });
    await screen.press("/");
    await screen.type("st");
    expect(screen.frame()).toContain("/ st");

    await act(async () => show());
    await screen.type("ag");
    expect(screen.frame()).toContain("/ st ");
    expect(screen.frame()).not.toContain("/ stag");
  });

  test("shows the filter again when a resize changes the layout", async () => {
    const screen = await open();
    await screen.toProduction();
    await screen.enter();
    await screen.press("/");
    await screen.type("url");
    await screen.resize(60, 20);
    expect(screen.frame()).not.toContain("Environments");
    expect(screen.frame()).toContain("/ url");
    expect(screen.frame()).toContain("REDIS_URL");
    expect(screen.frame()).not.toContain("SESSION_SECRET");

    await screen.enter();
    await screen.resize(120, 32);
    expect(screen.frame()).toContain("/ url");
    expect(screen.frame()).not.toContain("SESSION_SECRET");
  });

  test("draws nothing the terminal would act on, and keeps it out of the title", async () => {
    const title = spyOn(CliRenderer.prototype, "setTerminalTitle");
    try {
      const screen = await open({
        overrides: {
          project: { id: "p1", name: HOSTILE, ownerId: "u1", canEdit: true, canManage: true },
          environments: [{ id: "e1", name: HOSTILE }],
          folders: [{ id: "f1", name: HOSTILE, environmentId: "e1" }],
          secrets: [
            secret("s1", HOSTILE, "e1", 1),
            secret("s2", "INNER", "e1", 1, { folderId: "f1" }),
          ],
          decryptSecrets: async (list: Secret[]) =>
            new Map(list.map((item) => [item.id, `value ${HOSTILE}`])),
        },
      });
      expect(screen.frame()).toContain("x??]52;c;");
      expect(UNSAFE.test(screen.frame())).toBe(false);

      await screen.enter();
      await screen.press("v");
      expect(screen.frame()).toContain("value x??]52;c;");
      expect(UNSAFE.test(screen.frame())).toBe(false);

      await screen.enter();
      expect(screen.frame()).toContain("INNER");
      expect(UNSAFE.test(screen.frame())).toBe(false);

      const titles = title.mock.calls.map(([text]) => text);
      expect(titles.some((text) => text.includes("52;c;"))).toBe(true);
      expect(titles.filter((text) => UNSAFE.test(text))).toEqual([]);
    } finally {
      title.mockRestore();
    }
  });
});

describe("ProjectScreen loading an environment again", () => {
  const NOTICE = "Could not load the latest secrets. Open the environment again to retry.";
  const rows = { folders: [], secrets: secrets.filter((item) => item.id === "d1") };
  const answer = rows as unknown as EnvironmentData;

  /** Opens the first environment after its preview has loaded. The reload waits for an answer. */
  async function reopen(decryptable = true) {
    const api = getProtectedApi();
    const auth = spyOn(api, "ensureAuth").mockResolvedValue(undefined);
    const data = spyOn(api, "getEnvironmentData").mockResolvedValue(answer);
    restore = () => {
      auth.mockRestore();
      data.mockRestore();
    };
    const decrypted: string[][] = [];
    const screen = await open({
      harness: LoadingHarness,
      overrides: {
        decryptSecrets: async (list: Secret[]) => {
          decrypted.push(list.map((item) => item.id));
          return new Map(decryptable ? list.map((item) => [item.id, "the value"]) : []);
        },
      },
    });
    expect(screen.frame()).toContain("DEBUG");

    let reload = Promise.withResolvers<EnvironmentData>();
    const enterAgain = async () => {
      reload = Promise.withResolvers<EnvironmentData>();
      data.mockImplementationOnce(() => reload.promise);
      await screen.enter();
    };
    await enterAgain();
    return {
      ...screen,
      decrypted,
      enterAgain,
      succeed: async () => {
        reload.resolve(answer);
        await screen.settle();
      },
      fail: async () => {
        reload.reject(new Error("offline"));
        await screen.settle();
      },
    };
  }
  let restore = noop;
  afterEach(() => restore());

  const rowOf = (frame: string) => frame.split("\n").findIndex((line) => line.includes("DEBUG"));

  test("does not use the old values until the new ones are there", async () => {
    const screen = await reopen();
    const row = rowOf(screen.frame());
    expect(row).toBeGreaterThan(0);
    await screen.press("e");
    await screen.press("v");
    await screen.press("y");
    await screen.press("y", { shift: true });
    expect(screen.decrypted).toEqual([]);
    expect(screen.frame()).not.toContain("the value");

    await screen.succeed();
    expect(screen.frame()).not.toContain(NOTICE);
    expect(rowOf(screen.frame())).toBe(row);
    await screen.press("e");
    expect(screen.decrypted).toEqual([["d1"]]);
    expect(screen.frame()).toContain("DEBUG=");
  });

  test("says that it failed, keeps the rows and does not edit them", async () => {
    const screen = await reopen();
    const row = rowOf(screen.frame());
    await screen.fail();
    expect(screen.frame()).toContain(NOTICE);
    expect(rowOf(screen.frame())).toBe(row);

    await screen.press("e");
    expect(screen.decrypted).toEqual([]);
    expect(screen.frame()).not.toContain("DEBUG=");

    await screen.press("v");
    expect(screen.frame()).toContain("the value");
    expect(screen.frame()).toContain(NOTICE);
    await screen.press("v");

    // Opening it again is the retry the notice asks for.
    await screen.escape();
    expect(screen.frame()).toContain(NOTICE);
    await screen.enterAgain();
    await screen.succeed();
    expect(screen.frame()).not.toContain(NOTICE);
    await screen.press("e");
    expect(screen.frame()).toContain("DEBUG=");
  });

  test("copies under the notice after a failed reload", async () => {
    const screen = await reopen(false);
    await screen.fail();
    // An empty answer ends the copy before it reaches the clipboard of the machine.
    await screen.press("y");
    expect(screen.decrypted).toEqual([["d1"]]);
  });
});

describe("project rows", () => {
  const items = buildProjectItems(
    { viewLevel: "environment", environmentId: "e3", folderId: null },
    environments,
    folders,
    secrets,
    new Map(Object.entries(VALUES)),
  );
  const find = (name: string) => items.find((item) => item.name === name) as ProjectItem;
  const text = (segs: { text: string }[] = []) => segs.map((seg) => seg.text).join("");

  test("a folder says how many secrets it holds", () => {
    const row = itemRow(find("database"), { width: 80, keyWidth: 20, display: "masked" });
    expect(text(row.left)).toBe("database/");
    expect(text(row.right)).toBe("1 secret");
  });

  test("a secret shows its value only when values are shown", () => {
    const options = { width: 80, keyWidth: 20, environmentRotateEveryDays: 30, now: NOW };
    const masked = itemRow(find("REDIS_URL"), { ...options, display: "masked" });
    expect(text(masked.left)).toBe(`REDIS_URL${" ".repeat(14)}${MASKED_VALUE}`);
    expect(masked.right).toEqual([
      { text: "overdue  ", tone: "error" },
      { text: " 80d", tone: "muted" },
    ]);

    const shown = itemRow(find("REDIS_URL"), { ...options, display: "shown" });
    expect(shown.left[1]).toEqual({ text: "redis://cache.internal:6379", tone: "muted" });
  });

  test("the type gives way where the row is tight", () => {
    const options = { keyWidth: 20, display: "masked", now: NOW } as const;
    expect(text(itemRow(find("MAX_UPLOAD_MB"), { ...options, width: 80 }).right)).toContain(
      "number",
    );
    expect(text(itemRow(find("MAX_UPLOAD_MB"), { ...options, width: 44 }).right)).not.toContain(
      "number",
    );
  });

  test("a mask that does not fit gets shorter and never ends in an ellipsis", () => {
    const options = { keyWidth: 20, environmentRotateEveryDays: 30, now: NOW } as const;
    const row = itemRow(find("FEATURE_NEW_CHECKOUT"), { ...options, width: 47, display: "masked" });
    expect(text(row.right)).toBe("due soon   27d");
    // 47 cells, less the padding, the right side and the gap before it, leave 29.
    expect(text(row.left)).toBe(`FEATURE_NEW_CHECKOUT   ${"•".repeat(6)}`);

    const shown = itemRow(find("FEATURE_NEW_CHECKOUT"), {
      ...options,
      width: 47,
      display: "shown",
    });
    expect(shown.left[1]).toEqual({ text: "true", tone: "muted" });
  });

  test("the column of keys takes at most a little under half of the row", () => {
    expect(keyColumnWidth(items, 90)).toBe("FEATURE_NEW_CHECKOUT".length);
    expect(keyColumnWidth(items, 30)).toBe(12);
  });

  test("a label keeps its column in every row once one secret has it", () => {
    const columns = rightColumns(items, 30, NOW);
    expect(columns).toEqual({ label: "due soon".length, age: 4 });
    const options = { width: 80, keyWidth: 20, columns, environmentRotateEveryDays: 30, now: NOW };
    const right = (name: string) =>
      text(itemRow(find(name), { ...options, display: "masked" }).right);

    expect(right("REDIS_URL")).toBe(" overdue   80d");
    expect(right("DATABASE_URL")).toBe("           12d");
    // The types end in one column, whether a label follows them or not.
    expect(right("MAX_UPLOAD_MB")).toBe(`number   ${" ".repeat("due soon".length)}   20d`);
    expect(right("FEATURE_NEW_CHECKOUT")).toBe("boolean   due soon   27d");
    // The values of every row get the same room.
    const lefts = ["REDIS_URL", "DATABASE_URL"].map(
      (name) => text(itemRow(find(name), { ...options, display: "masked" }).left).length,
    );
    expect(lefts[0]).toBe(lefts[1]);
  });

  test("a list without a label keeps no column for one", () => {
    expect(rightColumns(items, undefined, NOW)).toEqual({ label: 0, age: 4 });
    expect(rightColumns([find("database")], 30, NOW)).toEqual({ label: 0, age: 0 });
  });

  test("an environment marks its rotation policy, so it is not read as an age", () => {
    const row = (name: string) => {
      const environment = environments.find((item) => item.name === name);
      return environmentRow({ type: "env", ...environment } as ProjectItem);
    };
    expect(text(row("production").right)).toBe("↻ 30d");
    expect(row("development").right).toEqual([]);
  });
});

describe("projectNotice", () => {
  const base = {
    reloadFailed: false,
    status: "owned",
    isOwner: true,
    canWrite: true,
    isViewer: false,
    inOrganization: false,
    waitingMembers: 0,
    pendingRotation: false,
  } as const;

  test("says nothing about a project in order", () => {
    expect(projectNotice(base)).toBeNull();
  });

  test("puts rows that may be old before everything else", () => {
    for (const status of ["owned", "archived", "restricted"] as const) {
      const notice = projectNotice({ ...base, status, pendingRotation: true, reloadFailed: true });
      expect(notice).toEqual({
        text: "Could not load the latest secrets. Open the environment again to retry.",
        tone: "error",
      });
    }
  });

  test("says that a device waits before what can wait longer", () => {
    const notice = projectNotice({ ...base, waitingDevices: 1, pendingRotation: true });
    expect(notice).toEqual({
      text: "A device is waiting for your approval. Answer it on the home screen.",
      tone: "info",
    });
  });

  test("puts what the person can act on first", () => {
    const notice = projectNotice({ ...base, waitingMembers: 1, pendingRotation: true });
    expect(notice?.tone).toBe("warning");
    expect(notice?.text).toBe(
      "A key rotation is pending. Press R to complete it.  1 member is waiting for access. Press a to approve them.",
    );
  });

  test("says one thing at a time where two would be cut", () => {
    const waiting = { ...base, waitingMembers: 2, pendingRotation: true };
    expect(projectNotice({ ...waiting, width: 76 })?.text).toBe(
      "A key rotation is pending. Press R to complete it.",
    );
    expect(projectNotice({ ...waiting, width: 120 })?.text).toContain("2 members are waiting");
    expect(projectNotice({ ...base, waitingMembers: 2, width: 76 })?.text).toBe(
      "2 members are waiting for access. Press a to approve them.",
    );
  });

  test("a read-only project says only that", () => {
    expect(projectNotice({ ...base, status: "archived", waitingMembers: 2 })?.text).toBe(
      "This project is archived and read-only.",
    );
    expect(projectNotice({ ...base, status: "restricted" })?.text).toBe(
      "Restricted: over the Free plan limit. Upgrade to Pro to edit.",
    );
    expect(projectNotice({ ...base, isViewer: true, inOrganization: true })).toEqual({
      text: "Read-only. Ask an organization admin for the editor role.",
      tone: "muted",
    });
  });
});

describe("projectCommands", () => {
  const base = {
    viewLevel: "environment",
    selected: undefined,
    showSecrets: false,
    readOnly: false,
    restricted: false,
    canManage: true,
    waitingMembers: 0,
    pendingRotation: false,
    reloadFailed: false,
  } as const;
  const titles = (commands: { title: string }[]) => commands.map((command) => command.title);

  test("turns editing off while the rows are from an earlier load", () => {
    const edit = (context: Parameters<typeof projectCommands>[0]) => ({
      command: projectCommands(context).find((command) => command.value === "edit")?.disabled,
      hint: projectHints({ ...context, busy: false, filtered: false }).find(
        (hint) => hint.key === "e",
      )?.disabled,
    });
    expect(edit(base)).toEqual({ command: false, hint: false });
    expect(edit({ ...base, reloadFailed: true })).toEqual({ command: true, hint: true });
  });

  test("lists what applies to where the focus is", () => {
    const onSecret = projectCommands({
      ...base,
      selected: {
        type: "secret",
        id: "s1",
        name: "A",
        value: null,
        secretType: "string",
        secretScope: "shared",
      },
    });
    expect(titles(onSecret)).toContain("Copy as KEY=value");
    expect(titles(onSecret)).not.toContain("Rename folder");
    expect(titles(onSecret)).not.toContain("Complete key rotation");

    const inSidebar = projectCommands({
      ...base,
      viewLevel: "environments",
      selected: { type: "env", id: "e1", name: "development" },
      pendingRotation: true,
      waitingMembers: 2,
    });
    expect(titles(inSidebar)).toEqual([
      "Open environment",
      "New environment",
      "Rename environment",
      "Delete environment",
      "Set rotation policy",
      "Manage collaborators",
      "Agent runs",
      "Usage",
      "Approve waiting members",
      "Complete key rotation",
      "Switch theme",
      "Open dashboard",
      "Back to projects",
      "Quit",
    ]);
  });

  test("keeps what this person may not do in the list, disabled", () => {
    const commands = projectCommands({ ...base, readOnly: true, canManage: false });
    const disabled = commands.filter((command) => command.disabled).map((command) => command.title);
    expect(disabled).toEqual([
      "Edit secrets",
      "New folder",
      "Set rotation policy",
      "Manage collaborators",
    ]);
  });
});
