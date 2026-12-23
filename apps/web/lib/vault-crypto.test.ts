import { describe, expect, test } from "bun:test";
import * as cli from "@repo/crypto";
import * as web from "./vault-crypto";

const PASSWORD = "Correct-Horse-Battery-9!";
const SECRET = "postgres://user:p@ssw0rd@db.internal:5432/app\nSECOND_LINE=✓";

describe("web vault crypto compatibility with @repo/crypto", () => {
  test("web unlocks keys created by the CLI and decrypts CLI-encrypted secrets", async () => {
    const cliUser = await cli.createUserKeys(PASSWORD);
    const { projectKey, encryptedProjectKey } = await cli.createProjectKey(cliUser.publicKey);
    const encryptedValue = await cli.encryptSecret(projectKey, SECRET);

    const webProjectKey = await web.unwrapProjectKey(
      encryptedProjectKey,
      cliUser.encryptedPrivateKey,
      PASSWORD,
      cliUser.salt,
    );
    expect(await web.decryptSecret(webProjectKey, encryptedValue)).toBe(SECRET);
  });

  test("CLI unlocks keys created by the web and decrypts web-encrypted secrets", async () => {
    const webUser = await web.createUserKeys(PASSWORD);
    const { projectKey, encryptedProjectKey } = await web.createProjectKey(webUser.publicKey);
    const encryptedValue = await web.encryptSecret(projectKey, SECRET);

    const cliProjectKey = await cli.unwrapProjectKey(
      encryptedProjectKey,
      webUser.encryptedPrivateKey,
      PASSWORD,
      webUser.salt,
    );
    expect(await cli.decryptSecret(cliProjectKey, encryptedValue)).toBe(SECRET);
  });

  test("a member opens with the CLI a project key granted in the web dashboard", async () => {
    const [admin, member] = await Promise.all([
      web.createUserKeys(PASSWORD),
      cli.createUserKeys(PASSWORD),
    ]);
    const { projectKey, encryptedProjectKey } = await web.createProjectKey(admin.publicKey);
    const encryptedValue = await web.encryptSecret(projectKey, SECRET);
    const request = {
      encryptedProjectKey,
      encryptedPrivateKey: admin.encryptedPrivateKey,
      salt: admin.salt,
      password: PASSWORD,
      members: [
        { userId: "member", publicKey: member.publicKey },
        { userId: "without_keys", publicKey: null },
      ],
    };

    const grants = await web.buildProjectKeyGrants(request);
    expect(grants.map((grant) => grant.userId)).toEqual(["member"]);
    const memberKey = await cli.unwrapProjectKey(
      grants[0]!.encryptedProjectKey,
      member.encryptedPrivateKey,
      PASSWORD,
      member.salt,
    );
    expect(await cli.decryptSecret(memberKey, encryptedValue)).toBe(SECRET);

    await expect(
      web.buildProjectKeyGrants({ ...request, password: "Wrong-Password-1!" }),
    ).rejects.toMatchObject({ code: "DECRYPTION_FAILED" });
    // The key the vault keeps in memory must stay impossible to export.
    const vaultKey = await web.unwrapProjectKey(
      encryptedProjectKey,
      admin.encryptedPrivateKey,
      PASSWORD,
      admin.salt,
    );
    expect(vaultKey.extractable).toBe(false);
  });

  test("Argon2id derivation produces the same AES key in both implementations", async () => {
    const salt = cli.generateSalt();

    const cliDerived = await cli.deriveKeyFromPassword(PASSWORD, salt);
    const webDerived = await web.deriveKeyFromPassword(PASSWORD, salt);

    const cliEncrypted = await cli.encryptWithAES(cliDerived, SECRET);
    expect(await web.decryptWithAES(webDerived, cliEncrypted)).toBe(SECRET);

    const webEncrypted = await web.encryptWithAES(webDerived, SECRET);
    expect(await cli.decryptWithAES(cliDerived, webEncrypted)).toBe(SECRET);
  });

  test("AES-256-GCM ciphertext is readable in both directions", async () => {
    const cliKey = await cli.generateAESKey();
    const webKey = await web.generateAESKey();

    const fromCli = await cli.encryptWithAES(cliKey, SECRET);
    expect(await web.decryptWithAES(cliKey, fromCli)).toBe(SECRET);

    const fromWeb = await web.encryptWithAES(webKey, SECRET);
    expect(await cli.decryptWithAES(webKey, fromWeb)).toBe(SECRET);
  });

  test("RSA-OAEP wrapped project keys unwrap across implementations", async () => {
    const cliKeys = await cli.generateRSAKeyPair();
    const webKeys = await web.generateRSAKeyPair();
    const cliPublic = await cli.exportPublicKey(cliKeys.publicKey);
    const webPublic = await web.exportPublicKey(webKeys.publicKey);

    const cliImportedWebPublic = await cli.importPublicKey(webPublic);
    const webImportedCliPublic = await web.importPublicKey(cliPublic);

    const cliAes = await cli.generateAESKey();
    const cliWrapped = await cli.wrapAESKeyWithRSA(cliAes, cliImportedWebPublic);
    const webUnwrapped = await web.unwrapAESKeyWithRSA(cliWrapped, webKeys.privateKey);
    const cliCiphertext = await cli.encryptWithAES(cliAes, SECRET);
    expect(await web.decryptWithAES(webUnwrapped, cliCiphertext)).toBe(SECRET);

    const webAes = await web.generateAESKey();
    const webWrapped = await web.wrapAESKeyWithRSA(webAes, webImportedCliPublic);
    const cliUnwrapped = await cli.unwrapAESKeyWithRSA(webWrapped, cliKeys.privateKey);
    const webCiphertext = await web.encryptWithAES(webAes, SECRET);
    expect(await cli.decryptWithAES(cliUnwrapped, webCiphertext)).toBe(SECRET);
  });

  test("password-protected private keys decrypt across implementations", async () => {
    const cliKeys = await cli.generateRSAKeyPair();
    const cliPublic = await cli.exportPublicKey(cliKeys.publicKey);
    const salt = cli.generateSalt();

    const cliEncrypted = await cli.encryptPrivateKeyWithPassword(
      cliKeys.privateKey,
      PASSWORD,
      salt,
    );
    const webPrivate = await web.decryptPrivateKeyWithPassword(cliEncrypted, PASSWORD, salt);
    const rsaMessage = await cli.encryptWithRSA(cliKeys.publicKey, "cli-to-web");
    expect(await web.decryptWithRSA(webPrivate, rsaMessage)).toBe("cli-to-web");

    const webKeys = await web.generateRSAKeyPair();
    const webEncrypted = await web.encryptPrivateKeyWithPassword(
      webKeys.privateKey,
      PASSWORD,
      salt,
    );
    const cliPrivate = await cli.decryptPrivateKeyWithPassword(webEncrypted, PASSWORD, salt);
    const webPublic = await web.exportPublicKey(webKeys.publicKey);
    const webMessage = await web.encryptWithRSA(await web.importPublicKey(webPublic), "web-to-cli");
    expect(await cli.decryptWithRSA(cliPrivate, webMessage)).toBe("web-to-cli");
    expect(cliPublic.length).toBeGreaterThan(0);
  });

  test("wrong password fails without exposing the key", async () => {
    const cliUser = await cli.createUserKeys(PASSWORD);
    const { encryptedProjectKey } = await cli.createProjectKey(cliUser.publicKey);

    await expect(
      web.unwrapProjectKey(
        encryptedProjectKey,
        cliUser.encryptedPrivateKey,
        "Wrong-Password-1!",
        cliUser.salt,
      ),
    ).rejects.toThrow(web.VaultCryptoError);
  });
});
