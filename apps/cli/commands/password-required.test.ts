import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import {
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptWithAES,
  encryptWithAES,
} from "@repo/crypto";
import * as apiModule from "../lib/api";
import { ensureUnlocked, getProjectKey } from "../lib/crypto";
import * as telemetryModule from "../lib/telemetry";
import { plain } from "../lib/ui.capture";
import importSecrets from "./import";
import push from "./push";
import rotate from "./rotate";
import run from "./run";

const CREDENTIALS = ["RELIC_SERVICE_TOKEN", "RELIC_API_KEY", "VERCEL_TOKEN"];
const TARGET = { environment: "staging", project: "proj_1" };

const COMMANDS: Array<[name: string, message: string, start: () => Promise<unknown>]> = [
  ["run", "No password set on this device", () => run(["true"], TARGET)],
  [
    "push",
    "Could not unlock your Relic keys",
    () => push({ ...TARGET, target: "vercel", vercelProject: "web", yes: true }),
  ],
  ["import", "No password available", () => importSecrets(".env", { ...TARGET, dryRun: true })],
  [
    "rotate",
    "No password set on this device",
    () => rotate("STRIPE_KEY", { ...TARGET, provider: "stripe", yes: true }),
  ],
];

describe("a command that needs the master password", () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  const environment = new Map<string, string | undefined>();
  let passwordSpy: ReturnType<typeof spyOn>;
  let stderrSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    for (const name of CREDENTIALS) {
      environment.set(name, process.env[name]);
      delete process.env[name];
    }
    process.env.VERCEL_TOKEN = "synthetic-platform";

    const add = <T extends { mockRestore: () => void }>(spy: T): T => {
      spies.push(spy);
      return spy;
    };
    const stop = (code?: unknown): never => {
      throw new Error(`exit ${String(code)}`);
    };
    add(
      spyOn(auth, "validateSession").mockResolvedValue({
        isValid: true,
        isExpired: false,
        session: { sessionToken: "synthetic-session" },
      } as Awaited<ReturnType<typeof auth.validateSession>>),
    );
    add(spyOn(auth, "canUnlock").mockResolvedValue(false));
    passwordSpy = add(spyOn(auth, "getPasswordFromStorage").mockResolvedValue(null));
    add(spyOn(apiModule, "getApi").mockReturnValue({} as apiModule.ProtectedApi));
    add(spyOn(telemetryModule, "exitWithTelemetry").mockImplementation(async (code) => stop(code)));
    add(spyOn(process, "exit").mockImplementation(stop));
    add(
      spyOn(globalThis, "fetch").mockImplementation((async () =>
        Response.json({ envs: [] })) as unknown as typeof fetch),
    );
    add(spyOn(console, "log").mockImplementation(() => {}));
    stderrSpy = add(spyOn(process.stderr, "write").mockImplementation(() => true));
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    for (const [name, value] of environment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const stderr = () =>
    plain(stderrSpy.mock.calls.map((call: unknown[]) => String(call[0])).join(""));

  test.each(COMMANDS)("%s refuses when there is none and nobody to ask", async (...command) => {
    const [, message, start] = command;
    await expect(start()).rejects.toThrow(/^exit [1-9]/);
    expect(stderr()).toContain(message);
    expect(stderr()).toContain("relic unlock");
    expect(passwordSpy).toHaveBeenCalledTimes(1);
  });

  test.each(COMMANDS)("%s says that the question was cancelled", async (...command) => {
    const [, , start] = command;
    passwordSpy.mockRejectedValue(new auth.PasswordPromptCancelledError());
    await expect(start()).rejects.toThrow("exit 1");
    // A terminal draws the two sentences on two lines, without the first period.
    expect(stderr()).toMatch(/Cancelled\.?\s+No password was entered\./);
    expect(passwordSpy).toHaveBeenCalledTimes(1);
  });
});

/** A device whose keychain is `saved`, with a master password or without one. */
function useDevice(password: string | null = null) {
  let saved: string | null = null;
  const store = auth.createPrivateKeyStore({
    keychain: {
      get: async () => saved,
      set: async (value) => {
        saved = value;
      },
      delete: async () => {
        saved = null;
      },
    },
    getPassword: async () => password,
    peekPassword: async () => password,
    isPasswordFromEnv: () => false,
  });
  const spies = [
    spyOn(auth, "unlockPrivateKey").mockImplementation(store.unlockPrivateKey),
    spyOn(auth, "canUnlock").mockImplementation(store.canUnlock),
    spyOn(auth, "getPasswordFromStorage").mockImplementation(async () => password),
  ];
  return { ...store, restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

async function account(password: string) {
  const keys = await createUserKeys(password);
  const privateKey = await decryptPrivateKeyWithPassword(
    keys.encryptedPrivateKey,
    password,
    keys.salt,
  );
  return { keys, privateKey, project: await createProjectKey(keys.publicKey) };
}

describe("a device that has the private key and no master password", () => {
  const PASSWORD = "Synthetic password 123!";

  test("opens a project key", async () => {
    const { keys, privateKey, project } = await account(PASSWORD);
    const device = useDevice();
    try {
      expect(await ensureUnlocked()).toBe(false);
      await device.savePrivateKey(privateKey, { userId: "user_1", publicKey: keys.publicKey });

      expect(await ensureUnlocked()).toBe(true);
      const opened = await getProjectKey(project.encryptedProjectKey, keys);
      expect(await decryptWithAES(opened, await encryptWithAES(project.projectKey, "value"))).toBe(
        "value",
      );
    } finally {
      device.restore();
    }
  });

  test("never uses the key of another account or from before a rotation", async () => {
    const older = await account(PASSWORD);
    const { keys, project } = await account(PASSWORD);
    const device = useDevice();
    try {
      await device.savePrivateKey(older.privateKey, {
        userId: "user_1",
        publicKey: older.keys.publicKey,
      });
      expect(await ensureUnlocked(keys.publicKey)).toBe(false);
      const refused = getProjectKey(project.encryptedProjectKey, keys);
      await expect(refused).rejects.toMatchObject({ code: "NO_PASSWORD" });
      // An old cache has no public key. The key is then tried, fails, and the caller loads new keys.
      const { publicKey: _, ...oldCache } = keys;
      const failed = getProjectKey(project.encryptedProjectKey, oldCache);
      await expect(failed).rejects.toMatchObject({ code: "UNKNOWN" });
    } finally {
      device.restore();
    }
  });
});

describe("a master password that doesn't open the project key", () => {
  test.each([
    [true, "Incorrect master password."],
    [false, "Failed to decrypt project key. Your stored password may be incorrect."],
  ])("typed %p gets its own message", async (isTyped, message) => {
    const keys = await createUserKeys("Synthetic password 123!");
    const { encryptedProjectKey } = await createProjectKey(keys.publicKey);
    const device = useDevice("Synthetic wrong password 1!");
    const typedSpy = spyOn(auth, "wasPasswordTyped").mockReturnValue(isTyped);
    try {
      const error = await getProjectKey(encryptedProjectKey, keys).catch((err: unknown) => err);
      expect(error).toMatchObject({ code: "DECRYPTION_FAILED", message });
    } finally {
      typedSpy.mockRestore();
      device.restore();
    }
  });
});
