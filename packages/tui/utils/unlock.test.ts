import { beforeEach, describe, expect, test } from "bun:test";
import { createProjectKey } from "@repo/crypto";
import { accountKeys, accountPrivateKey, device, PASSWORD, resetAccount } from "../testing/account";

const { getProjectKey } = await import("./crypto");
const { canOpenAccount } = await import("./unlock");

const account = { id: "u1", email: "ada@example.com", ...accountKeys };

async function raw(key: CryptoKey): Promise<string> {
  return Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64");
}

beforeEach(resetAccount);

describe("canOpenAccount", () => {
  test("needs the private key or the password of the account", async () => {
    expect(await canOpenAccount(account)).toBe(false);
    device.privateKey = accountPrivateKey;
    expect(await canOpenAccount(account)).toBe(true);
    Object.assign(device, { privateKey: null, password: PASSWORD });
    expect(await canOpenAccount(account)).toBe(true);
  });

  test("a password from before a change opens nothing", async () => {
    device.password = "an older one";
    expect(await canOpenAccount(account)).toBe(false);
  });

  test("a private key from before a rotation opens nothing", async () => {
    Object.assign(device, { privateKey: accountPrivateKey, privateKeyOf: "older public key" });
    expect(await canOpenAccount(account)).toBe(false);
  });

  test("the saved key opens the account with an older password beside it", async () => {
    Object.assign(device, { privateKey: accountPrivateKey, password: "an older one" });
    expect(await canOpenAccount(account)).toBe(true);
  });
});

describe("getProjectKey", () => {
  test("opens with the private key of the device alone, and with the password", async () => {
    const { projectKey, encryptedProjectKey } = await createProjectKey(accountKeys.publicKey);
    device.privateKey = accountPrivateKey;
    expect(await raw(await getProjectKey(encryptedProjectKey, accountKeys))).toBe(
      await raw(projectKey),
    );
    Object.assign(device, { privateKey: null, password: PASSWORD });
    expect(await raw(await getProjectKey(encryptedProjectKey, accountKeys))).toBe(
      await raw(projectKey),
    );
  });

  test("says that the device is locked, or that the password is wrong", async () => {
    const { encryptedProjectKey } = await createProjectKey(accountKeys.publicKey);
    await expect(getProjectKey(encryptedProjectKey, accountKeys)).rejects.toMatchObject({
      code: "LOCKED",
    });
    device.password = "an older one";
    await expect(getProjectKey(encryptedProjectKey, accountKeys)).rejects.toMatchObject({
      code: "DECRYPTION_FAILED",
    });
  });
});
