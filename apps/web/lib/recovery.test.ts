import { beforeAll, describe, expect, test } from "bun:test";
import { createProjectKey as createWithCli, decryptPrivateKeyWithPassword } from "@repo/crypto";
import { wrapWithPasskey } from "@repo/crypto/unlock";
import { recoveryCodeText } from "./recovery-code-file";
import {
  type AccountCopy,
  createKeysWithPassword,
  createKeysWithRecoveryCode,
  currentCopies,
  encryptWithNewPassword,
  openErrorKey,
  openWithPasskey,
  openWithPassword,
  openWithRecoveryCode,
  passwordIsRecoveryCode,
  prepareRecoveryCode,
} from "./recovery";
import { unwrapAESKeyWithRSA } from "./vault-crypto";

const PASSWORD = "Synthetic-Pass-1";
const prf = (byte: number) => ({
  status: "ok" as const,
  credentialId: "cred",
  prfOutput: new Uint8Array(32).fill(byte),
});
const row = (copy: Omit<AccountCopy, "id" | "kind" | "createdAt">, kind: AccountCopy["kind"]) => ({
  id: kind,
  kind,
  createdAt: 0,
  ...copy,
});

let account: Awaited<ReturnType<typeof createKeysWithPassword>>;
let noPassword: Awaited<ReturnType<typeof createKeysWithRecoveryCode>>;

beforeAll(async () => {
  [account, noPassword] = await Promise.all([
    createKeysWithPassword(PASSWORD),
    createKeysWithRecoveryCode(),
  ]);
});

/** Proves that a key opens a project that was encrypted for the account. */
async function opensProjects(privateKey: CryptoKey, publicKey: string) {
  const { encryptedProjectKey } = await createWithCli(publicKey);
  return !!(await unwrapAESKeyWithRSA(encryptedProjectKey, privateKey));
}
const failure = (promise: Promise<unknown>) => promise.then(() => null, openErrorKey);

describe("ways to open the account key in the browser", () => {
  test("a password opens it, a wrong one says so", async () => {
    const { keys } = account;
    const opened = await openWithPassword(keys, { recoveryCode: null }, PASSWORD);
    expect(opened.openedWith).toBe("password");
    expect(await opensProjects(opened.privateKey, keys.publicKey)).toBe(true);
    expect(await failure(openWithPassword(keys, { recoveryCode: null }, "nope"))).toBe(
      "vault.errorPassword",
    );
  });

  test("a recovery code opens it, also when typed into the password field", async () => {
    const { keys, privateKey } = account;
    const { code, copy } = await prepareRecoveryCode(privateKey, keys.publicKey);
    const copies = { recoveryCode: row(copy, "recovery_code") };
    const typed = code.toLowerCase().replaceAll("-", " ");
    for (const open of [openWithRecoveryCode, openWithPassword]) {
      expect((await open(keys, copies, typed)).openedWith).toBe("recovery_code");
    }
    const other = await prepareRecoveryCode(privateKey, keys.publicKey);
    expect(await failure(openWithRecoveryCode(keys, copies, other.code))).toBe(
      "recovery.errorCodeWrong",
    );
    expect(await failure(openWithRecoveryCode(keys, copies, code.slice(1)))).toBe(
      "recovery.errorCodeInvalid",
    );
  });

  test("a passkey opens it only with its own output", async () => {
    const { keys, privateKey } = account;
    const copy = await wrapWithPasskey(privateKey, keys.publicKey, prf(1).prfOutput);
    const copies = currentCopies(
      [row({ ...copy, credentialId: "cred" }, "passkey")],
      keys.publicKey,
    );
    const opened = await openWithPasskey(keys, copies, prf(1));
    expect(await opensProjects(opened.privateKey, keys.publicKey)).toBe(true);
    expect(await failure(openWithPasskey(keys, copies, prf(2)))).toBe("recovery.errorPasskeyWrong");
    expect(await failure(openWithPasskey(keys, copies, { ...prf(1), credentialId: "x" }))).toBe(
      "recovery.errorPasskeyWrong",
    );
    expect(await failure(openWithPasskey(keys, copies, { status: "unsupported" }))).toBe(
      "recovery.errorPasskeyUnsupported",
    );
  });

  test("copies of older keys count as none", async () => {
    const { copy } = await prepareRecoveryCode(account.privateKey, account.keys.publicKey);
    expect(currentCopies([row(copy, "recovery_code")], noPassword.keys.publicKey)).toEqual({
      recoveryCode: null,
      passkeys: [],
    });
  });
});

describe("an account without a master password", () => {
  test("opens with its code before any copy is saved, and in clients that know only passwords", async () => {
    const { keys, recovery } = noPassword;
    const opened = await openWithRecoveryCode(keys, { recoveryCode: null }, recovery.code);
    expect(await opensProjects(opened.privateKey, keys.publicKey)).toBe(true);
    expect(
      await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, recovery.code, keys.salt),
    ).toBeTruthy();
  });

  test("is told apart until the password or the code is made again", async () => {
    const { keys, recovery, privateKey } = noPassword;
    const copies = { recoveryCode: row(recovery.copy, "recovery_code") };
    expect(passwordIsRecoveryCode(keys, copies)).toBe(true);
    expect(passwordIsRecoveryCode(keys, { recoveryCode: null })).toBe(false);
    expect(passwordIsRecoveryCode(null, { recoveryCode: null })).toBe(false);

    const { newSalt } = await encryptWithNewPassword(privateKey, PASSWORD);
    expect(passwordIsRecoveryCode({ salt: newSalt }, copies)).toBe(false);
  });

  test("a new code replaces the old one as the password too", async () => {
    const { keys, recovery, privateKey } = noPassword;
    const next = await prepareRecoveryCode(privateKey, keys.publicKey);
    const changed = await encryptWithNewPassword(privateKey, next.code, next.copy.salt);
    const nextKeys = {
      publicKey: keys.publicKey,
      encryptedPrivateKey: changed.newEncryptedPrivateKey,
      salt: changed.newSalt,
    };
    const copies = { recoveryCode: row(next.copy, "recovery_code") };
    expect(passwordIsRecoveryCode(nextKeys, copies)).toBe(true);
    expect(await failure(openWithPassword(nextKeys, copies, recovery.code))).toBe(
      "recovery.errorCodeWrong",
    );
    expect((await openWithPassword(nextKeys, copies, next.code)).openedWith).toBe("password");
  });
});

test("the saved file has the code on a line of its own", () => {
  const text = recoveryCodeText({
    title: "Title",
    account: "ada@example.com",
    code: "AAAA-BBBB",
    created: "Created",
    note: "Note",
  });
  expect(text.split("\n")).toContain("AAAA-BBBB");
  expect(text).toContain("ada@example.com");
});
