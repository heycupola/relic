import { beforeAll, describe, expect, test } from "bun:test";
import {
  exportPublicKey,
  generateRSAKeyPair,
  unwrapAESKeyWithRSA,
  createProjectKey,
} from "./index";
import {
  createDeviceLinkKeys,
  deviceLinkCode,
  generateRecoveryCode,
  isKeyPair,
  matchesDeviceLinkCode,
  normalizeRecoveryCode,
  openFromDevice,
  parsePrivateKey,
  sealForDevice,
  serializePrivateKey,
  unwrapWithPasskey,
  unwrapWithRecoveryCode,
  wrapWithPasskey,
  wrapWithRecoveryCode,
} from "./unlock";

let account: { privateKey: CryptoKey; publicKey: string };
let other: { privateKey: CryptoKey; publicKey: string };

async function createAccount() {
  const pair = await generateRSAKeyPair();
  return { privateKey: pair.privateKey, publicKey: await exportPublicKey(pair.publicKey) };
}

beforeAll(async () => {
  [account, other] = await Promise.all([createAccount(), createAccount()]);
});

const failsWith = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toMatchObject({ code });

/** Proves that a key works for what the account needs it for. */
async function opensProjects(privateKey: CryptoKey) {
  const { encryptedProjectKey } = await createProjectKey(account.publicKey);
  return !!(await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey));
}

describe("recovery code", () => {
  test("has 8 groups of 4, and no two are the same", async () => {
    const codes = await Promise.all(Array.from({ length: 50 }, generateRecoveryCode));
    for (const code of codes)
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(new Set(codes).size).toBe(50);
  });

  test("reads a code as people type it", async () => {
    const code = await generateRecoveryCode();
    const typed = ` ${code.toLowerCase().replaceAll("-", " ").replaceAll("0", "o").replaceAll("1", "l")}\n`;
    expect(await normalizeRecoveryCode(typed)).toBe(code);
  });

  test("finds a wrong, missing or swapped character before anything is decrypted", async () => {
    const code = await generateRecoveryCode();
    const changed = (code[0] === "2" ? "3" : "2") + code.slice(1);
    for (const input of [
      "",
      "hunter2",
      code.slice(0, -1),
      `${code}0`,
      changed,
      `U${code.slice(1)}`,
    ]) {
      await failsWith(normalizeRecoveryCode(input), "INVALID_CODE");
    }
  });

  test("opens the private key, and another code does not", async () => {
    const code = await generateRecoveryCode();
    const wrapped = await wrapWithRecoveryCode(account.privateKey, account.publicKey, code);
    const opened = await unwrapWithRecoveryCode(wrapped, account.publicKey, code.toLowerCase());
    expect(await opensProjects(opened)).toBe(true);
    await failsWith(
      unwrapWithRecoveryCode(wrapped, account.publicKey, await generateRecoveryCode()),
      "WRONG_KEY",
    );
  });

  test("does not back up or open the key of another account", async () => {
    const code = await generateRecoveryCode();
    await failsWith(
      wrapWithRecoveryCode(other.privateKey, account.publicKey, code),
      "KEY_MISMATCH",
    );
    const wrapped = await wrapWithRecoveryCode(other.privateKey, other.publicKey, code);
    await failsWith(unwrapWithRecoveryCode(wrapped, account.publicKey, code), "WRONG_KEY");
  });
});

describe("passkey", () => {
  test("opens the private key with the same PRF output only", async () => {
    const prf = crypto.getRandomValues(new Uint8Array(32));
    const wrapped = await wrapWithPasskey(account.privateKey, account.publicKey, prf);
    expect(
      await opensProjects(await unwrapWithPasskey(wrapped, account.publicKey, prf.buffer)),
    ).toBe(true);
    await failsWith(
      unwrapWithPasskey(wrapped, account.publicKey, crypto.getRandomValues(new Uint8Array(32))),
      "WRONG_KEY",
    );
  });

  test("a copy for one method can't be passed off as another", async () => {
    const code = await generateRecoveryCode();
    const wrapped = await wrapWithRecoveryCode(account.privateKey, account.publicKey, code);
    await failsWith(
      unwrapWithPasskey(wrapped, account.publicKey, new TextEncoder().encode(code)),
      "WRONG_KEY",
    );
  });
});

describe("device link", () => {
  test("moves the private key to the device that asked", async () => {
    const request = await createDeviceLinkKeys(account.publicKey);
    expect(request.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(
      await matchesDeviceLinkCode(request.code.toLowerCase(), request.publicKey, account.publicKey),
    ).toBe(true);
    const sealed = await sealForDevice(account.privateKey, account.publicKey, request.publicKey);
    expect(await opensProjects(await openFromDevice(sealed, account.publicKey, request))).toBe(
      true,
    );
  });

  test("a swapped request key has another code", async () => {
    const [request, attacker] = await Promise.all([
      createDeviceLinkKeys(account.publicKey),
      createDeviceLinkKeys(account.publicKey),
    ]);
    expect(await matchesDeviceLinkCode(request.code, attacker.publicKey, account.publicKey)).toBe(
      false,
    );
    expect(await deviceLinkCode(request.publicKey, account.publicKey)).toBe(request.code);
  });

  test("one key has one code for one account", async () => {
    const request = await createDeviceLinkKeys(account.publicKey);
    expect(await deviceLinkCode(request.publicKey, other.publicKey)).not.toBe(request.code);
    // atob ignores spaces, so without a check this would be the same key with another code.
    const respelled = `${request.publicKey} `;
    await failsWith(deviceLinkCode(respelled, account.publicKey), "KEY_MISMATCH");
    expect(await matchesDeviceLinkCode(request.code, respelled, account.publicKey)).toBe(false);
    await failsWith(
      sealForDevice(account.privateKey, account.publicKey, respelled),
      "KEY_MISMATCH",
    );
  });

  test("another device or another account can't open the answer", async () => {
    const [request, eavesdropper] = await Promise.all([
      createDeviceLinkKeys(account.publicKey),
      createDeviceLinkKeys(account.publicKey),
    ]);
    const sealed = await sealForDevice(account.privateKey, account.publicKey, request.publicKey);
    await failsWith(openFromDevice(sealed, account.publicKey, eavesdropper), "WRONG_KEY");
    await failsWith(openFromDevice(sealed, other.publicKey, request), "WRONG_KEY");
    await failsWith(openFromDevice("garbage", account.publicKey, request), "WRONG_KEY");
  });
});

describe("stored private key", () => {
  test("comes back only for the account it belongs to", async () => {
    const serialized = await serializePrivateKey(account.privateKey);
    expect(await opensProjects(await parsePrivateKey(serialized, account.publicKey))).toBe(true);
    await failsWith(parsePrivateKey(serialized, other.publicKey), "KEY_MISMATCH");
    await failsWith(parsePrivateKey("%%%", account.publicKey), "KEY_MISMATCH");
    expect(await isKeyPair(account.privateKey, other.publicKey)).toBe(false);
  });
});
