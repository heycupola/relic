import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type AccountWithKeys, approveDevice, type PendingDevice } from "@repo/auth";
import { createUserKeys, decryptPrivateKeyWithPassword } from "@repo/crypto";
import { generateRecoveryCode, isKeyPair, wrapWithRecoveryCode } from "@repo/crypto/unlock";
import { Command } from "commander";
import { NetworkError } from "../lib/api";
import { plain } from "../lib/ui.capture";
import { deviceName, type UnlockBackend } from "../lib/unlock";
import {
  offerUnlock,
  registerUnlockCommand,
  unlock,
  type UnlockDeps,
  type UnlockOptions,
  type UnlockWay,
} from "./unlock";

const PASSWORD = "Synthetic password 123!";

let account: AccountWithKeys;
let privateKey: CryptoKey;
let recoveryCode: string;
let copies: Awaited<ReturnType<UnlockBackend["listCopies"]>>;

beforeAll(async () => {
  const keys = await createUserKeys(PASSWORD);
  account = { id: "user_1", email: "ada@example.com", ...keys };
  privateKey = await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt);
  recoveryCode = await generateRecoveryCode();
  const copy = await wrapWithRecoveryCode(privateKey, keys.publicKey, recoveryCode);
  copies = [{ id: "copy_1", kind: "recovery_code", createdAt: 0, ...copy }];
});

let stdout: string[] = [];
let stderr: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
  stdout = [];
  stderr = [];
  spies.push(
    spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      stdout.push(args.map(String).join(" "));
    }),
    spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      stderr.push(args.map(String).join(" "));
    }),
    spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  expect(printed()).not.toContain(recoveryCode);
});

const printed = () => plain([...stdout, ...stderr].join("\n"));
const documents = () => stdout.map((line) => JSON.parse(line));

type Row = PendingDevice & { status: "pending" | "approved" | "denied"; sealed?: string };

/** A locked device, and what happened to it. */
function setup(overrides: Partial<UnlockDeps> = {}, backendOverrides: Partial<UnlockBackend> = {}) {
  const seen = {
    exits: [] as number[],
    saved: [] as CryptoKey[],
    opened: [] as string[],
    finished: [] as string[],
    offered: [] as UnlockWay[][],
    listening: 0,
  };
  let row: Row | null = null;
  let stop = () => {};
  const backend: UnlockBackend = {
    getAccount: async () => account,
    listCopies: async () => copies,
    async request({ publicKey, deviceName: name }) {
      row = {
        id: "link_1",
        deviceName: name,
        publicKey,
        status: "pending",
        createdAt: 1,
        expiresAt: 600_001,
      };
      return { id: row.id, expiresAt: row.expiresAt };
    },
    get: async () => row && { status: row.status, sealedPrivateKey: row.sealed },
    listPending: async () => (row ? [row] : []),
    async approve({ sealedPrivateKey }) {
      row = { ...row!, status: "approved", sealed: sealedPrivateKey };
    },
    async deny() {
      row = { ...row!, status: "denied" };
    },
    async finish(id) {
      seen.finished.push(id);
      row = null;
    },
    ...backendOverrides,
  };
  const never = async () => {
    throw new Error("not expected here");
  };
  const deps: UnlockDeps = {
    backend: () => backend,
    requireSession: async () => {},
    openWithThisDevice: async () => null,
    isPasswordFromEnv: () => false,
    isKeychainAvailable: async () => true,
    async remember(owner, key) {
      expect(owner.id).toBe("user_1");
      seen.saved.push(key);
      return true;
    },
    unlockWithPassword: never,
    isInteractive: () => true,
    async chooseWay(ways) {
      seen.offered.push(ways);
      return "device";
    },
    askRecoveryCode: never,
    readStdin: never,
    async openUrl(url) {
      seen.opened.push(url);
    },
    onInterrupt(next) {
      stop = next;
      seen.listening++;
      return () => {
        seen.listening--;
      };
    },
    sleep: async () => {},
    async exit(code) {
      seen.exits.push(code);
      return undefined as never;
    },
    ...overrides,
  };
  return {
    deps,
    backend,
    seen,
    interrupt: () => stop(),
    /** Does what a person does on the other device. */
    async approve(code: string) {
      await approveDevice(backend, { account, privateKey, device: row!, code });
    },
  };
}

const run = (options: UnlockOptions, deps: UnlockDeps) => unlock(options, deps);

describe("relic unlock --device", () => {
  test("--json prints the code, waits, saves the key and cleans up", async () => {
    const { deps, seen, approve } = setup({
      sleep: async () => {
        await approve(documents()[0].code);
      },
    });
    await run({ device: true, json: true, open: false }, deps);

    const [waiting, done, ...rest] = documents();
    expect(waiting).toEqual({
      status: "waiting",
      code: expect.stringMatching(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/),
      url: expect.stringMatching(/\/dashboard\/unlock-device#[0-9A-Z-]{14}$/),
      expiresAt: 600_001,
    });
    expect(waiting.url).toEndWith(`#${waiting.code}`);
    expect(done).toEqual({ status: "unlocked" });
    expect(rest).toEqual([]);
    expect(await isKeyPair(seen.saved[0]!, account.publicKey)).toBe(true);
    expect(seen).toMatchObject({ exits: [], opened: [], finished: ["link_1"], listening: 0 });
  });

  test("opens the page, and a browser that doesn't open is no failure", async () => {
    let approveNow: (code: string) => Promise<void>;
    const opened: string[] = [];
    const { deps, seen, approve } = setup({
      openUrl: async (url) => {
        opened.push(url);
        throw new Error("no browser");
      },
      sleep: () => approveNow(opened[0]!.split("#")[1]!),
    });
    approveNow = approve;
    await run({ device: true }, deps);
    expect(printed()).toContain("This device is unlocked");
    expect(printed()).toContain(opened[0]!);
    expect(seen.exits).toEqual([]);
  });

  test("reports a refusal and a request that ran out", async () => {
    for (const [act, code] of [
      ["deny", "device_request_denied"],
      ["finish", "device_request_expired"],
    ] as const) {
      stdout = [];
      const { deps, seen, backend } = setup({
        sleep: async () => {
          await backend[act]("link_1");
        },
      });
      await run({ device: true, json: true }, deps);
      expect(documents().at(-1)).toEqual({ error: { code, message: expect.any(String) } });
      expect(seen).toMatchObject({ exits: [1], saved: [], listening: 0 });
      expect(seen.finished).toContain("link_1");
    }
  });

  test("Ctrl-C deletes the request", async () => {
    const { deps, seen, interrupt } = setup({ sleep: async () => interrupt() });
    await run({ device: true }, deps);
    expect(printed()).toContain("Cancelled");
    expect(seen).toMatchObject({ exits: [130], finished: ["link_1"], saved: [], listening: 0 });
  });

  test("goes on when the network is away for a moment", async () => {
    let failures = 2;
    const { deps, seen, approve, backend } = setup({
      sleep: async () => {
        if (failures === 1) await approve(documents()[0].code);
      },
    });
    const { get } = backend;
    backend.get = async (id) => {
      if (failures-- > 0) throw new NetworkError("Couldn't reach Relic.");
      return get(id);
    };
    await run({ device: true, json: true }, deps);
    expect(documents().at(-1)).toEqual({ status: "unlocked" });
    expect(seen.exits).toEqual([]);
  });

  test("makes no request on a device that could not keep the key", async () => {
    const { deps, seen, backend } = setup({ isKeychainAvailable: async () => false });
    const request = spyOn(backend, "request");
    await run({ device: true, json: true }, deps);
    const [{ error }] = documents();
    expect(error.code).toBe("password_not_saved");
    expect(error.message).toContain("this process only");
    expect(request).not.toHaveBeenCalled();
    expect(seen.exits).toEqual([1]);
  });

  test("a keychain that refuses the key leaves the device locked", async () => {
    const { deps, seen, approve } = setup({
      remember: async () => false,
      sleep: () => approve(documents()[0].code),
    });
    await run({ device: true, json: true }, deps);
    expect(documents().at(-1).error).toMatchObject({ code: "password_not_saved" });
    expect(seen).toMatchObject({ exits: [1], finished: ["link_1"] });
  });
});

describe("relic unlock --recovery-code", () => {
  test("reads the code from stdin in both forms", async () => {
    for (const input of [`${recoveryCode.toLowerCase()}\n`, JSON.stringify({ recoveryCode })]) {
      stdout = [];
      const { deps, seen } = setup({ readStdin: async () => input, isInteractive: () => false });
      await run({ recoveryCode: true, stdin: true, json: true }, deps);
      expect(documents()).toEqual([{ status: "unlocked" }]);
      expect(await isKeyPair(seen.saved[0]!, account.publicKey)).toBe(true);
    }
  });

  test("names what is wrong with a code", async () => {
    const other = await generateRecoveryCode();
    const cases: Array<[string, string, typeof copies]> = [
      ["nonsense", "recovery_code_invalid", copies],
      [other, "recovery_code_wrong", copies],
      [recoveryCode, "no_recovery_code", []],
      ["", "invalid_option", copies],
    ];
    for (const [input, code, list] of cases) {
      stdout = [];
      const { deps, seen } = setup(
        { readStdin: async () => input },
        { listCopies: async () => list },
      );
      await run({ recoveryCode: true, stdin: true, json: true }, deps);
      expect(documents()).toEqual([{ error: { code, message: expect.any(String) } }]);
      expect(seen).toMatchObject({ exits: [1], saved: [] });
    }
  });

  test("asks again after a mistake, at most three times", async () => {
    const answers = ["nonsense", recoveryCode];
    const first = setup({ askRecoveryCode: async () => answers.shift()! });
    await run({ recoveryCode: true }, first.deps);
    expect(first.seen.saved).toHaveLength(1);
    expect(first.seen.exits).toEqual([]);

    let asked = 0;
    const second = setup({
      askRecoveryCode: async () => {
        asked++;
        return "nonsense";
      },
    });
    await run({ recoveryCode: true }, second.deps);
    expect(asked).toBe(3);
    expect(second.seen.exits).toEqual([1]);
  });
});

describe("relic unlock", () => {
  test("offers what can work, with another device first", async () => {
    for (const [list, ways] of [
      [copies, ["device", "password", "recovery_code"]],
      [[], ["device", "password"]],
    ] as Array<[typeof copies, UnlockWay[]]>) {
      const offered: UnlockWay[][] = [];
      const { deps, seen } = setup(
        {
          chooseWay: async (choices) => {
            offered.push(choices);
            return null;
          },
        },
        { listCopies: async () => list },
      );
      await run({}, deps);
      expect(offered).toEqual([ways]);
      expect(seen.exits).toEqual([1]);
    }
    expect(printed()).toContain("still locked");
  });

  test("leaves the master password to its own command", async () => {
    for (const [worked, exits] of [
      [true, []],
      [false, [1]],
    ] as const) {
      const { deps, seen } = setup({
        chooseWay: async () => "password",
        unlockWithPassword: async () => worked,
      });
      await run({}, deps);
      expect(seen.exits).toEqual([...exits]);
    }
  });

  test("does nothing on an unlocked device", async () => {
    const { deps, seen } = setup({ openWithThisDevice: async () => privateKey });
    await run({ device: true, json: true }, deps);
    expect(documents()).toEqual([{ status: "unlocked" }]);
    expect(seen).toMatchObject({ exits: [], saved: [], finished: [] });
  });

  test("says that a wrong RELIC_PASSWORD stands in the way", async () => {
    const { deps } = setup({ isPasswordFromEnv: () => true });
    await run({ device: true, json: true }, deps);
    expect(documents()[0].error).toMatchObject({ code: "password_incorrect" });
  });

  test("refuses options that don't fit, before any request", async () => {
    const cases: Array<[UnlockOptions, boolean]> = [
      [{ device: true, recoveryCode: true }, true],
      [{ stdin: true }, true],
      [{ open: false }, true],
      [{ json: true }, true],
      [{ json: true, recoveryCode: true }, true],
      [{}, false],
      [{ recoveryCode: true }, false],
    ];
    for (const [options, interactive] of cases) {
      stdout = [];
      const { deps, seen } = setup({
        isInteractive: () => interactive,
        requireSession: async () => {
          throw new Error("asked too early");
        },
      });
      await run({ ...options, json: true }, deps);
      expect(documents()[0].error.code).toBe("invalid_option");
      expect(seen.exits).toEqual([1]);
    }
  });

  test("an account without keys has nothing to unlock", async () => {
    const { deps } = setup({}, { getAccount: async () => ({ id: "user_1" }) });
    await run({ device: true, json: true }, deps);
    expect(documents()[0].error).toMatchObject({ code: "no_keys" });
  });
});

describe("the offer after a login", () => {
  test("asks nothing where nothing is locked or nobody can answer", async () => {
    for (const overrides of [
      { isInteractive: () => false },
      { isPasswordFromEnv: () => true },
      { isKeychainAvailable: async () => false },
      { openWithThisDevice: async () => privateKey },
    ] as Partial<UnlockDeps>[]) {
      const { deps, seen } = setup(overrides);
      await offerUnlock(deps);
      expect(seen.offered).toEqual([]);
    }
    const { deps, seen } = setup({}, { getAccount: async () => ({ id: "user_1" }) });
    await offerUnlock(deps);
    expect(seen.offered).toEqual([]);
    expect(printed()).toBe("");
  });

  test("never makes the login fail", async () => {
    const later = setup({ chooseWay: async () => null });
    await offerUnlock(later.deps);
    expect(printed()).toContain("relic unlock");

    const denied = setup({ sleep: async () => void (await denied.backend.deny("link_1")) });
    await offerUnlock(denied.deps);
    expect(printed()).toContain("denied");
    expect([...later.seen.exits, ...denied.seen.exits]).toEqual([]);
  });
});

test("the command hands its options on", async () => {
  const seen: UnlockOptions[] = [];
  const program = new Command();
  registerUnlockCommand(program, async (options) => void seen.push(options));
  await program.parseAsync(["unlock", "--device", "--no-open", "--json"], { from: "user" });
  await program
    .parseAsync(["unlock", "--recovery-code", "--stdin"], { from: "user" })
    .catch(() => {});
  expect(seen[0]).toMatchObject({ device: true, open: false, json: true });
  expect(seen[1]).toMatchObject({ recoveryCode: true, stdin: true });
});

test("the name of the device has no network suffix", () => {
  expect(deviceName("studio.local")).toBe("studio (CLI)");
  expect(deviceName("")).toBe("Relic CLI");
});
