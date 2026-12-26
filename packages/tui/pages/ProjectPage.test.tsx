/** @jsxImportSource @opentui/react */
import { afterEach, describe, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, useCallback, useState } from "react";
import { projectCommands } from "../components/project/commands";
import { projectNotice } from "../components/project/notices";
import { ProjectScreen, type ProjectScreenProps } from "../components/project/ProjectScreen";
import { itemRow, keyColumnWidth, MASKED_VALUE } from "../components/project/rows";
import { Toast } from "../components/ui/Toast";
import { TaskProvider } from "../hooks/useTaskQueue";
import type { Secret } from "../types/models";
import { buildProjectItems, type ProjectItem } from "../utils/projectItems";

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
  } = {},
) {
  const calls: Calls = {};
  const setup = await testRender(
    <Harness calls={calls} overrides={options.overrides} props={options.props} />,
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
});

describe("projectNotice", () => {
  const base = {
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

  test("puts what the person can act on first", () => {
    const notice = projectNotice({ ...base, waitingMembers: 1, pendingRotation: true });
    expect(notice?.tone).toBe("warning");
    expect(notice?.text).toBe(
      "A key rotation is pending. Press R to complete it.  1 member is waiting for access. Press a to approve them.",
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
  } as const;
  const titles = (commands: { title: string }[]) => commands.map((command) => command.title);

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
