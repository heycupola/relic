import {
  deviceLinkCode,
  matchesDeviceLinkCode,
  sealForDevice,
  UnlockError,
} from "@repo/crypto/unlock";

/** One entry of `api.deviceLink.listPending`. */
export interface DeviceRequest {
  id: string;
  /** Text of the asking device. It proves nothing about who asks. */
  deviceName: string;
  publicKey: string;
  createdAt: number;
  expiresAt: number;
}

export interface DeviceMatch {
  request: DeviceRequest;
  /** Computed here from the key of the request, in its one spelling. */
  code: string;
}

/** The waiting request that the code from the device belongs to. */
export async function findDeviceRequest(
  requests: DeviceRequest[],
  input: string,
  accountPublicKey: string,
): Promise<DeviceMatch | null> {
  for (const request of requests) {
    if (await matchesDeviceLinkCode(input, request.publicKey, accountPublicKey)) {
      return { request, code: await deviceLinkCode(request.publicKey, accountPublicKey) };
    }
  }
  return null;
}

/**
 * The private key of the account, encrypted for the device whose code the person has checked.
 * It looks at the code again, so no other path can hand over a key that nobody compared.
 */
export async function sealForRequest(
  privateKey: CryptoKey,
  accountPublicKey: string,
  request: Pick<DeviceRequest, "publicKey">,
  code: string,
): Promise<string> {
  if (!(await matchesDeviceLinkCode(code, request.publicKey, accountPublicKey))) {
    throw new UnlockError("KEY_MISMATCH", "The code is not the one of this request.");
  }
  return sealForDevice(privateKey, accountPublicKey, request.publicKey);
}
