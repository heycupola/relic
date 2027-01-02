import { describe, expect, test } from "bun:test";
import { createDeviceLinkKeys, isKeyPair, openFromDevice } from "@repo/crypto/unlock";
import { type DeviceRequest, findDeviceRequest, sealForRequest } from "./device-approval";
import { exportPublicKey, generateRSAKeyPair } from "./vault-crypto";

/** The code depends on it as on any text. */
const ACCOUNT_KEY = "synthetic-account-key";

function requestOf(publicKey: string, id: string): DeviceRequest {
  return { id, publicKey, deviceName: "laptop", createdAt: 0, expiresAt: 1 };
}

describe("approving a device", () => {
  test("finds the request by its code, as a person types it", async () => {
    const [first, second] = await Promise.all([
      createDeviceLinkKeys(ACCOUNT_KEY),
      createDeviceLinkKeys(ACCOUNT_KEY),
    ]);
    const requests = [requestOf(first.publicKey, "first"), requestOf(second.publicKey, "second")];
    const typed = second.code.toLowerCase().replaceAll("-", " ");
    expect(await findDeviceRequest(requests, typed, ACCOUNT_KEY)).toEqual({
      request: requests[1]!,
      code: second.code,
    });
    expect(await findDeviceRequest(requests, "0000-0000-0000", ACCOUNT_KEY)).toBeNull();
    expect(await findDeviceRequest([], first.code, ACCOUNT_KEY)).toBeNull();
  });

  test("seals the key for the device with this code and for no other", async () => {
    const account = await generateRSAKeyPair();
    const publicKey = await exportPublicKey(account.publicKey);
    const [device, swapped] = await Promise.all([
      createDeviceLinkKeys(publicKey),
      createDeviceLinkKeys(publicKey),
    ]);

    const sealed = await sealForRequest(account.privateKey, publicKey, device, device.code);
    const received = await openFromDevice(sealed, publicKey, device);
    expect(await isKeyPair(received, publicKey)).toBe(true);

    await expect(
      sealForRequest(account.privateKey, publicKey, swapped, device.code),
    ).rejects.toMatchObject({ code: "KEY_MISMATCH" });
  });
});
