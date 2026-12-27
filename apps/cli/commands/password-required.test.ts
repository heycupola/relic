import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as auth from "@repo/auth";
import { createProjectKey, createUserKeys } from "@repo/crypto";
import * as apiModule from "../lib/api";
import { getProjectKey } from "../lib/crypto";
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
    expect(stderr()).toContain("relic password unlock");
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

describe("a master password that doesn't open the project key", () => {
  test.each([
    [true, "Incorrect master password."],
    [false, "Failed to decrypt project key. Your stored password may be incorrect."],
  ])("typed %p gets its own message", async (isTyped, message) => {
    const keys = await createUserKeys("Synthetic password 123!");
    const { encryptedProjectKey } = await createProjectKey(keys.publicKey);
    const spies = [
      spyOn(auth, "getPasswordFromStorage").mockResolvedValue("Synthetic wrong password 1!"),
      spyOn(auth, "wasPasswordTyped").mockReturnValue(isTyped),
    ];
    try {
      const error = await getProjectKey(
        encryptedProjectKey,
        keys.encryptedPrivateKey,
        keys.salt,
      ).catch((err: unknown) => err);
      expect(error).toMatchObject({ code: "DECRYPTION_FAILED", message });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
