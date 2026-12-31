import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { type AccountWithKeys, type PendingDevice } from "@repo/auth";
import { createUserKeys, decryptPrivateKeyWithPassword } from "@repo/crypto";
import {
  createDeviceLinkKeys,
  type DeviceLinkKeys,
  isKeyPair,
  openFromDevice,
} from "@repo/crypto/unlock";
import { ConvexError } from "convex/values";
import { DesktopConsentError } from "../lib/desktop-consent";
import { plain } from "../lib/ui.capture";
import type { UnlockBackend } from "../lib/unlock";
import { deviceApprove, type DeviceDeps, deviceDeny, deviceList } from "./device";

const PASSWORD = "Synthetic password 123!";
const TICKET = "ab".repeat(32);

let account: AccountWithKeys;
let privateKey: CryptoKey;
let keys: DeviceLinkKeys;
let device: PendingDevice;

beforeAll(async () => {
  const userKeys = await createUserKeys(PASSWORD);
  account = { id: "user_1", email: "ada@example.com", ...userKeys };
  privateKey = await decryptPrivateKeyWithPassword(
    userKeys.encryptedPrivateKey,
    PASSWORD,
    userKeys.salt,
  );
  keys = await createDeviceLinkKeys(userKeys.publicKey);
  device = {
    id: "link_1",
    deviceName: "Ada's \u001B[2Jlaptop",
    publicKey: keys.publicKey,
    createdAt: 1_000,
    expiresAt: 601_000,
  };
});

let stdout: string[] = [];
let stderr: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
  stdout = [];
  stderr = [];
  const capture = (to: string[]) => (chunk: unknown) => {
    to.push(String(chunk));
    return true;
  };
  spies.push(
    spyOn(console, "log").mockImplementation((text: unknown) => void stdout.push(String(text))),
    spyOn(console, "error").mockImplementation((text: unknown) => void stderr.push(String(text))),
    spyOn(process.stdout, "write").mockImplementation(capture(stdout)),
    spyOn(process.stderr, "write").mockImplementation(capture(stderr)),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const printed = () => plain([...stdout, ...stderr].join("\n"));
const json = () => JSON.parse(stdout.join("\n"));

function setup(overrides: Partial<DeviceDeps> = {}, backendOverrides: Partial<UnlockBackend> = {}) {
  const seen = {
    exits: [] as number[],
    sealed: [] as Array<{ id: string; sealedPrivateKey: string }>,
    denied: [] as string[],
    consents: [] as unknown[],
    questions: [] as string[],
    presence: 0,
  };
  const never = async () => {
    throw new Error("not expected here");
  };
  const backend: UnlockBackend = {
    getAccount: async () => account,
    listCopies: never,
    request: never,
    get: never,
    finish: never,
    listPending: async () => [device],
    approve: async (args) => seen.sealed.push(args),
    deny: async (id) => seen.denied.push(id),
    ...backendOverrides,
  };
  const deps: DeviceDeps = {
    backend: () => backend,
    requireSession: async () => {},
    openWithThisDevice: async () => privateKey,
    unlockPrivateKey: async () => privateKey,
    isInteractive: () => true,
    askCode: async () => keys.code,
    confirm: async (question) => {
      seen.questions.push(question);
      return true;
    },
    confirmPresence: () => {
      seen.presence++;
      return "confirmed";
    },
    assertDesktopAllowed: () => {},
    readTicket: async () => TICKET,
    requestConsent: async (action, ticket) => {
      seen.consents.push([action, ticket]);
    },
    now: () => 1_000,
    exit: async (code) => {
      seen.exits.push(code);
      return undefined as never;
    },
    ...overrides,
  };
  return { deps, seen };
}

const action = () => ({
  kind: "device-approve",
  accountId: "user_1",
  email: "ada@example.com",
  requestId: "link_1",
  deviceName: device.deviceName,
  code: keys.code,
});
const desktop = { desktop: true, stdin: true, json: true };

describe("relic device approve", () => {
  test("asks for the code, shows the device, and sends a key that only it can open", async () => {
    const { deps, seen } = setup();
    await deviceApprove(undefined, {}, deps);

    const [{ id, sealedPrivateKey }] = seen.sealed as [(typeof seen.sealed)[0]];
    expect(id).toBe("link_1");
    const opened = await openFromDevice(sealedPrivateKey, account.publicKey, keys);
    expect(await isKeyPair(opened, account.publicKey)).toBe(true);
    expect(seen.questions).toHaveLength(1);
    expect(seen.presence).toBe(1);
    expect(printed()).toContain(keys.code);
    expect(printed()).toContain("Ada's ?[2Jlaptop is approved");
    expect(stdout.join("")).not.toContain("\u001B[2J");
    expect(seen.exits).toEqual([]);
  });

  test("takes the code as it was typed, and nothing happens without a yes", async () => {
    const { deps, seen } = setup({ confirm: async () => false, askCode: async () => null });
    await deviceApprove(keys.code.toLowerCase().replaceAll("-", ""), {}, deps);
    expect(printed()).toContain("Nothing was approved");
    await deviceApprove(undefined, {}, deps);
    expect(seen.sealed).toEqual([]);
    expect(seen.exits).toEqual([1]);
  });

  test("asks again after a wrong code, and gives up at the third", async () => {
    const codes = ["0000-0000-0000", keys.code];
    const first = setup({ askCode: async () => codes.shift()! });
    await deviceApprove(undefined, {}, first.deps);
    expect(first.seen.sealed).toHaveLength(1);

    let asked = 0;
    const second = setup({
      askCode: async () => {
        asked++;
        return "0000-0000-0000";
      },
    });
    await deviceApprove(undefined, {}, second.deps);
    expect(asked).toBe(3);
    expect(second.seen).toMatchObject({ sealed: [], exits: [1] });
  });

  test("sends nothing when the login password is not confirmed", async () => {
    const { deps, seen } = setup({ confirmPresence: () => "refused" });
    await deviceApprove(keys.code, {}, deps);
    expect(printed()).toContain("The login password wasn't confirmed");
    expect(seen).toMatchObject({ sealed: [], exits: [1] });
  });

  test("does not ask again after the master password was typed", async () => {
    const { deps, seen } = setup({ openWithThisDevice: async () => null });
    await deviceApprove(keys.code, {}, deps);
    expect(seen.sealed).toHaveLength(1);
    expect(seen.presence).toBe(0);
  });

  test("needs a person", async () => {
    const { deps, seen } = setup({
      isInteractive: () => false,
      requireSession: async () => {
        throw new Error("asked too early");
      },
    });
    await deviceApprove(keys.code, {}, deps);
    expect(printed()).toContain("needs a person");
    stdout = [];
    await deviceApprove(keys.code, { json: true }, deps);
    expect(json().error.code).toBe("approval_required");
    expect(seen).toMatchObject({ sealed: [], exits: [1, 1] });
  });

  test("asks Relic Desktop about exactly what --review printed", async () => {
    const { deps, seen } = setup({ isInteractive: () => false });
    await deviceApprove(keys.code, { review: true, json: true }, deps);
    expect(json()).toEqual({ action: action() });
    // The app signs this text, so the order counts.
    expect(Object.keys(json().action)).toEqual(Object.keys(action()));
    expect(seen.sealed).toEqual([]);

    stdout = [];
    await deviceApprove(keys.code, desktop, deps);
    expect(seen.consents).toEqual([[action(), TICKET]]);
    expect(json()).toEqual({ status: "approved", name: device.deviceName });
    expect(seen.sealed).toHaveLength(1);
  });

  test("sends nothing when the app refuses", async () => {
    const { deps, seen } = setup({
      requestConsent: async () => {
        throw new DesktopConsentError("Not accepted.", "ticket_rejected");
      },
    });
    await deviceApprove(keys.code, desktop, deps);
    expect(json().error.code).toBe("ticket_rejected");
    expect(seen).toMatchObject({ sealed: [], exits: [1] });
  });

  test("reports each failure with its code", async () => {
    const convex = (code: string) => async () => {
      throw new ConvexError({ code, message: "x" });
    };
    const cases: Array<[string | undefined, Partial<DeviceDeps>, Partial<UnlockBackend>, string]> =
      [
        [undefined, {}, {}, "invalid_option"],
        ["0000-0000-0000", {}, {}, "device_code_mismatch"],
        [keys.code, {}, { listPending: async () => [] }, "request_not_found"],
        [keys.code, { openWithThisDevice: async () => null }, {}, "password_required"],
        [keys.code, {}, { getAccount: async () => ({ id: "user_1" }) }, "no_keys"],
        [keys.code, {}, { approve: convex("REQUEST_NOT_FOUND") }, "device_request_expired"],
        [keys.code, {}, { approve: convex("INVALID_OPERATION") }, "request_closed"],
      ];
    for (const [code, overrides, backend, expected] of cases) {
      stdout = [];
      const { deps, seen } = setup(overrides, backend);
      await deviceApprove(code, desktop, deps);
      expect(json().error.code).toBe(expected);
      expect(seen.exits).toEqual([1]);
    }
  });
});

test("relic device list prints the waiting devices, never their keys", async () => {
  const { deps } = setup();
  await deviceList({ json: true }, deps);
  expect(json()).toEqual({
    devices: [{ id: "link_1", name: device.deviceName, createdAt: 1_000, expiresAt: 601_000 }],
  });
  stdout = [];
  await deviceList({}, deps);
  for (const text of ["Ada's ?[2Jlaptop", "10m", "link_1", "relic device approve"]) {
    expect(printed()).toContain(text);
  }
  const none = setup({}, { listPending: async () => [] });
  await deviceList({}, none.deps);
  expect(printed()).toContain("No device is waiting");
});

test("relic device deny refuses a waiting device and knows no other ID", async () => {
  const { deps, seen } = setup();
  await deviceDeny("link_1", { json: true }, deps);
  expect(json()).toEqual({ status: "denied" });
  stdout = [];
  await deviceDeny("link_2", { json: true }, deps);
  expect(json().error.code).toBe("request_not_found");
  expect(seen).toMatchObject({ denied: ["link_1"], exits: [1] });
});
