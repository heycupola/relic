import { beforeAll, describe, expect, test } from "bun:test";
import { createUserKeys, decryptPrivateKeyWithPassword } from "@repo/crypto";
import { isKeyPair } from "@repo/crypto/unlock";
import {
  approveDevice,
  type DeviceLinkBackend,
  findPendingDevice,
  type PendingDevice,
  rememberPrivateKey,
  requestDeviceUnlock,
  waitForDeviceUnlock,
} from "./deviceLink";
import type { AccountWithKeys } from "./recovery";

const PASSWORD = "Synthetic password 123!";
const HOUR_MS = 60 * 60 * 1000;

let account: AccountWithKeys;
let privateKey: CryptoKey;

beforeAll(async () => {
  const keys = await createUserKeys(PASSWORD);
  account = { id: "user_1", email: "ada@example.com", ...keys };
  privateKey = await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt);
});

/** Relic with room for one request. */
function createRelic() {
  const finished: string[] = [];
  let row: (PendingDevice & { status: "pending" | "approved" | "denied"; sealed?: string }) | null =
    null;
  const backend: DeviceLinkBackend = {
    getAccount: async () => account,
    async request({ publicKey, deviceName }) {
      row = {
        id: "link_1",
        deviceName,
        publicKey,
        status: "pending",
        createdAt: 0,
        expiresAt: 600_000,
      };
      return { id: row.id, expiresAt: row.expiresAt };
    },
    get: async () => row && { status: row.status, sealedPrivateKey: row.sealed },
    listPending: async () => (row?.status === "pending" ? [row] : []),
    async approve({ sealedPrivateKey }) {
      row = { ...row!, status: "approved", sealed: sealedPrivateKey };
    },
    async finish(id) {
      finished.push(id);
      row = null;
    },
  };
  return {
    backend,
    finished,
    deny: () => (row = { ...row!, status: "denied" }),
    expire: () => (row = null),
  };
}

describe("a device that asks for the key", () => {
  test("gets it once another device approved the code", async () => {
    const { backend, finished } = createRelic();
    const request = await requestDeviceUnlock(backend, "studio (CLI)");
    let polls = 0;
    const waiting = waitForDeviceUnlock(backend, request, {
      sleep: async () => {
        if (++polls !== 2) return;
        // As a person types it.
        const code = request.code.toLowerCase().replaceAll("-", " ");
        const device = await findPendingDevice(
          await backend.listPending(),
          code,
          account.publicKey,
        );
        expect(device.deviceName).toBe("studio (CLI)");
        await approveDevice(backend, { account, privateKey, device, code });
      },
    });
    expect(await isKeyPair(await waiting, account.publicKey)).toBe(true);
    expect(polls).toBe(2);
    expect(finished).toEqual(["link_1"]);
  });

  test("deletes the request whatever ends the wait", async () => {
    const stop = new AbortController();
    const cases: Array<[(relic: ReturnType<typeof createRelic>) => void, object, object]> = [
      [(relic) => relic.deny(), {}, { code: "device_request_denied" }],
      [(relic) => relic.expire(), {}, { code: "device_request_expired" }],
      [() => stop.abort(new Error("stopped")), { signal: stop.signal }, { message: "stopped" }],
    ];
    for (const [end, options, error] of cases) {
      const relic = createRelic();
      const request = await requestDeviceUnlock(relic.backend, "studio");
      const waiting = waitForDeviceUnlock(relic.backend, request, {
        ...options,
        sleep: async () => end(relic),
      });
      await expect(waiting).rejects.toMatchObject(error);
      expect(relic.finished).toEqual(["link_1"]);
    }
  });

  test("stops at the lifetime of a request, also when the server is out of reach", async () => {
    const { backend, finished } = createRelic();
    const request = await requestDeviceUnlock(backend, "studio");
    let time = 0;
    const waits: number[] = [];
    const waiting = waitForDeviceUnlock(
      {
        ...backend,
        get: async () => {
          throw new Error("offline");
        },
      },
      request,
      {
        isTemporary: () => true,
        elapsed: () => time,
        sleep: async (ms) => {
          time += ms;
          waits.push(ms);
        },
      },
    );
    await expect(waiting).rejects.toMatchObject({ code: "device_request_expired" });
    expect(time).toBeGreaterThanOrEqual(600_000);
    expect(time).toBeLessThan(HOUR_MS);
    expect(waits[0]).toBe(2_000);
    expect(waits.at(-1)).toBe(5_000);
    expect(finished).toEqual(["link_1"]);
  });

  test("passes on an error that asking again won't fix", async () => {
    const { backend, finished } = createRelic();
    const request = await requestDeviceUnlock(backend, "studio");
    const get = async () => {
      throw new Error("signed out");
    };
    const waiting = waitForDeviceUnlock({ ...backend, get }, request, { sleep: async () => {} });
    await expect(waiting).rejects.toThrow("signed out");
    expect(finished).toEqual(["link_1"]);
  });

  test("refuses an answer that is not the key of this account", async () => {
    const { backend } = createRelic();
    const request = await requestDeviceUnlock(backend, "studio");
    await backend.approve({ id: request.id, sealedPrivateKey: "AAAA.AAAA" });
    const waiting = waitForDeviceUnlock(backend, request, { sleep: async () => {} });
    await expect(waiting).rejects.toMatchObject({ code: "damaged" });
  });
});

test("never seals the key for a request that has another code", async () => {
  const { backend } = createRelic();
  const request = await requestDeviceUnlock(backend, "studio");
  const other = await requestDeviceUnlock(backend, "swapped");
  const [device] = await backend.listPending();
  const sent: unknown[] = [];
  const approving = approveDevice(
    { approve: async (args) => sent.push(args) },
    { account, privateKey, device: device!, code: request.code },
  );
  await expect(approving).rejects.toMatchObject({ code: "device_code_mismatch" });
  expect(sent).toEqual([]);
  expect(await findPendingDevice([device!], other.code, account.publicKey)).toBe(device!);
  await expect(findPendingDevice([], other.code, account.publicKey)).rejects.toMatchObject({
    code: "request_not_found",
  });
});

test("saves the key with the current keys of the account, and says when only memory has it", async () => {
  for (const isSaved of [true, false]) {
    const owners: unknown[] = [];
    const cached: unknown[] = [];
    const result = await rememberPrivateKey(account, privateKey, {
      savePrivateKey: async (_key, owner) => {
        owners.push(owner);
        return isSaved;
      },
      cacheKeys: async (keys) => {
        cached.push(keys);
      },
      now: () => 5,
    });
    expect(result).toBe(isSaved);
    expect(owners).toEqual([{ userId: "user_1", publicKey: account.publicKey }]);
    expect(cached).toEqual([
      {
        encryptedPrivateKey: account.encryptedPrivateKey,
        salt: account.salt,
        publicKey: account.publicKey,
        keysUpdatedAt: 5,
      },
    ]);
  }
});
