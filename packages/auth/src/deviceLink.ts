/**
 * How a signed-in device gets the private key from another one. The CLI and the terminal UI share
 * this. The calls to Relic are injected, so nothing here knows a client.
 */
import {
  createDeviceLinkKeys,
  type DeviceLinkKeys,
  matchesDeviceLinkCode,
  openFromDevice,
  sealForDevice,
} from "@repo/crypto/unlock";
import { savePrivateKey } from "./privateKey";
import { type AccountWithKeys, type RecoveryAccount, requireKeys } from "./recovery";
import { type CachedUserKeys, cacheUserKeys, getUserKeyCacheDb } from "./userKeyCache";

/** The lifetime of a request on the server. */
const WAIT_LIMIT_MS = 10 * 60 * 1000;
/** People answer within the first minutes or walk over to another desk. */
const FAST_POLL_MS = 2_000;
const FAST_POLL_PERIOD_MS = 2 * 60 * 1000;
const SLOW_POLL_MS = 5_000;
const FINISH_TIMEOUT_MS = 3_000;

export type DeviceLinkErrorCode =
  | "device_request_expired"
  | "device_request_denied"
  /** No waiting device has the code that was typed. */
  | "device_code_mismatch"
  /** No device is waiting. */
  | "request_not_found"
  /** The answer does not open to the key of this account. */
  | "damaged";

/** The message is for people. It never holds a key. */
export class DeviceLinkError extends Error {
  constructor(
    message: string,
    readonly code: DeviceLinkErrorCode,
  ) {
    super(message);
    this.name = "DeviceLinkError";
  }
}

/** One entry of `api.deviceLink.listPending`. */
export interface PendingDevice {
  id: string;
  deviceName: string;
  publicKey: string;
  createdAt: number;
  expiresAt: number;
}

/** The calls to Relic. Each one throws what the client throws. */
export interface DeviceLinkBackend {
  /** Always from the server, never from a cache. */
  getAccount(): Promise<RecoveryAccount>;
  /** `api.deviceLink.request` */
  request(args: { publicKey: string; deviceName: string }): Promise<{
    id: string;
    expiresAt: number;
  }>;
  /** `api.deviceLink.get` */
  get(id: string): Promise<{
    status: "pending" | "approved" | "denied";
    sealedPrivateKey?: string;
  } | null>;
  /** `api.deviceLink.listPending` */
  listPending(): Promise<PendingDevice[]>;
  /** `api.deviceLink.approve` */
  approve(args: { id: string; sealedPrivateKey: string }): Promise<unknown>;
  /** `api.deviceLink.finish` */
  finish(id: string): Promise<unknown>;
}

/** A request of this device. `code` is for the person, never for the server. */
export interface DeviceUnlockRequest {
  id: string;
  code: string;
  expiresAt: number;
  account: AccountWithKeys;
  keys: DeviceLinkKeys;
}

/** Asks the other devices of the account for the private key. */
export async function requestDeviceUnlock(
  backend: Pick<DeviceLinkBackend, "getAccount" | "request">,
  deviceName: string,
): Promise<DeviceUnlockRequest> {
  const account = requireKeys(await backend.getAccount());
  const keys = await createDeviceLinkKeys(account.publicKey);
  const { id, expiresAt } = await backend.request({ publicKey: keys.publicKey, deviceName });
  return { id, code: keys.code, expiresAt, account, keys };
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export interface WaitOptions {
  /** Stops the wait, which then throws the reason of the signal. */
  signal?: AbortSignal;
  /** Whether to ask again after this error, for example when the network is away for a moment. */
  isTemporary?: (err: unknown) => boolean;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** A clock that only runs forward. The clock of the device may be wrong, so it is not compared. */
  elapsed?: () => number;
}

/** Deletes the request. The server deletes it later anyway, so nobody waits long for this. */
export async function finishDeviceUnlock(
  backend: Pick<DeviceLinkBackend, "finish">,
  id: string,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, FINISH_TIMEOUT_MS);
  });
  await Promise.race([backend.finish(id).catch(() => {}), limit]);
  clearTimeout(timer);
}

/**
 * Waits for the answer of another device and opens it. The request is deleted at the end, whether
 * it was answered, refused, stopped or too old.
 */
export async function waitForDeviceUnlock(
  backend: Pick<DeviceLinkBackend, "get" | "finish">,
  request: DeviceUnlockRequest,
  {
    signal,
    isTemporary = () => false,
    sleep = abortableSleep,
    elapsed = () => performance.now(),
  }: WaitOptions = {},
): Promise<CryptoKey> {
  const expired = () =>
    new DeviceLinkError("The request expired before it was approved.", "device_request_expired");
  const start = elapsed();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const waited = elapsed() - start;
      if (waited >= WAIT_LIMIT_MS) throw expired();
      await sleep(waited < FAST_POLL_PERIOD_MS ? FAST_POLL_MS : SLOW_POLL_MS, signal);
      signal?.throwIfAborted();

      let state: Awaited<ReturnType<DeviceLinkBackend["get"]>>;
      try {
        state = await backend.get(request.id);
      } catch (err) {
        if (isTemporary(err)) continue;
        throw err;
      }
      if (!state) throw expired();
      if (state.status === "denied") {
        throw new DeviceLinkError(
          "The request was denied on another device.",
          "device_request_denied",
        );
      }
      if (state.status === "approved" && state.sealedPrivateKey) {
        try {
          return await openFromDevice(
            state.sealedPrivateKey,
            request.account.publicKey,
            request.keys,
          );
        } catch {
          throw new DeviceLinkError(
            "The answer of the other device could not be opened. Try again.",
            "damaged",
          );
        }
      }
    }
  } finally {
    await finishDeviceUnlock(backend, request.id);
  }
}

/** The waiting device with this code. The code itself never goes to the server. */
export async function findPendingDevice(
  devices: PendingDevice[],
  code: string,
  accountPublicKey: string,
): Promise<PendingDevice> {
  if (devices.length === 0) {
    throw new DeviceLinkError("No device is waiting to be unlocked.", "request_not_found");
  }
  for (const device of devices) {
    if (await matchesDeviceLinkCode(code, device.publicKey, accountPublicKey)) return device;
  }
  throw new DeviceLinkError(
    "No waiting device has this code. Check it for a typing mistake.",
    "device_code_mismatch",
  );
}

/**
 * Gives the private key to a waiting device. `code` is what the person typed. It is checked here
 * once more, because it is all that shows whose request this is.
 */
export async function approveDevice(
  backend: Pick<DeviceLinkBackend, "approve">,
  {
    account,
    privateKey,
    device,
    code,
  }: { account: AccountWithKeys; privateKey: CryptoKey; device: PendingDevice; code: string },
): Promise<void> {
  await findPendingDevice([device], code, account.publicKey);
  const sealedPrivateKey = await sealForDevice(privateKey, account.publicKey, device.publicKey);
  await backend.approve({ id: device.id, sealedPrivateKey });
}

export interface RememberKeyOptions {
  /** False when the keychain did not take it. */
  savePrivateKey?: typeof savePrivateKey;
  cacheKeys?: (keys: CachedUserKeys) => Promise<void>;
  now?: () => number;
}

/**
 * Saves the private key on this device and updates the key cache, so that a cache from before a
 * key rotation doesn't make the saved key look out of date. False when only this process has it.
 */
export async function rememberPrivateKey(
  account: AccountWithKeys,
  privateKey: CryptoKey,
  {
    savePrivateKey: save = savePrivateKey,
    cacheKeys = async (keys) => cacheUserKeys(await getUserKeyCacheDb(), keys),
    now = Date.now,
  }: RememberKeyOptions = {},
): Promise<boolean> {
  const isSaved = await save(privateKey, { userId: account.id, publicKey: account.publicKey });
  await cacheKeys({
    encryptedPrivateKey: account.encryptedPrivateKey,
    salt: account.salt,
    publicKey: account.publicKey,
    keysUpdatedAt: now(),
  }).catch(() => {
    // A cache miss only costs one extra fetch.
  });
  return isSaved;
}
