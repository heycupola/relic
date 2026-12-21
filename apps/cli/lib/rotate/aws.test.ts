import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { awsRotationAdapterFactory } from "./aws";
import { createFakeRotateDeps } from "./test-helpers";
import { RotationError } from "./types";

const NOW = new Date("2026-12-21T12:34:56Z");
const ADMIN_ENV = {
  AWS_ACCESS_KEY_ID: "AKIAADMIN1234567890",
  AWS_SECRET_ACCESS_KEY: "admin-secret-key",
  AWS_SESSION_TOKEN: "session-token",
};

const CREATE_RESPONSE = `<CreateAccessKeyResponse xmlns="https://iam.amazonaws.com/doc/2010-05-08/">
  <CreateAccessKeyResult>
    <AccessKey>
      <UserName>app-user</UserName>
      <AccessKeyId>AKIANEW1234567890</AccessKeyId>
      <Status>Active</Status>
      <SecretAccessKey>new+secret&amp;more</SecretAccessKey>
    </AccessKey>
  </CreateAccessKeyResult>
</CreateAccessKeyResponse>`;

const DELETE_RESPONSE = `<DeleteAccessKeyResponse xmlns="https://iam.amazonaws.com/doc/2010-05-08/"/>`;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

describe("AWS IAM rotation adapter", () => {
  test("creates a key with a SigV4-signed request and revokes the old key", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({
      env: ADMIN_ENV,
      now: () => NOW.getTime(),
      fetch: ({ bodyText }) =>
        bodyText?.includes("Action=CreateAccessKey")
          ? { text: CREATE_RESPONSE }
          : { text: DELETE_RESPONSE },
    });

    const adapter = await awsRotationAdapterFactory.create(
      {
        provider: "aws",
        environment: "production",
        key: "AWS_CREDENTIALS",
        awsUserName: "app-user",
      },
      deps,
    );

    const oldValue = JSON.stringify({
      accessKeyId: "AKIAOLD1234567890",
      secretAccessKey: "old-secret",
    });
    const created = await adapter.create(oldValue);

    expect(created.value).toBe(
      JSON.stringify({ accessKeyId: "AKIANEW1234567890", secretAccessKey: "new+secret&more" }),
    );
    expect(created.oldCredentialLabel).toContain("AKIAOLD1234567890");
    expect(created.newCredentialLabel).toContain("AKIANEW1234567890");
    expect(JSON.stringify(created)).not.toContain("old-secret");

    const createCall = fetchCalls[0]!;
    expect(createCall.url).toBe("https://iam.amazonaws.com/");
    expect(createCall.method).toBe("POST");
    expect(createCall.bodyText).toBe("Action=CreateAccessKey&Version=2010-05-08&UserName=app-user");
    expect(createCall.headers["content-type"]).toBe(
      "application/x-www-form-urlencoded; charset=utf-8",
    );
    expect(createCall.headers["x-amz-date"]).toBe("20261221T123456Z");
    expect(createCall.headers["x-amz-security-token"]).toBe("session-token");

    // Independent SigV4 calculation with node:crypto.
    const canonicalHeaders =
      "content-type:application/x-www-form-urlencoded; charset=utf-8\n" +
      "host:iam.amazonaws.com\n" +
      "x-amz-date:20261221T123456Z\n" +
      "x-amz-security-token:session-token\n";
    const signedHeaders = "content-type;host;x-amz-date;x-amz-security-token";
    const canonicalRequest = [
      "POST",
      "/",
      "",
      canonicalHeaders,
      signedHeaders,
      sha256(createCall.bodyText!),
    ].join("\n");
    const scope = "20261221/us-east-1/iam/aws4_request";
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      "20261221T123456Z",
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const kDate = hmac("AWS4admin-secret-key", "20261221");
    const kRegion = hmac(kDate, "us-east-1");
    const kService = hmac(kRegion, "iam");
    const kSigning = hmac(kService, "aws4_request");
    const signature = hmac(kSigning, stringToSign).toString("hex");
    expect(createCall.headers.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=AKIAADMIN1234567890/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    );

    await adapter.revoke(oldValue, created);

    const revokeCall = fetchCalls[1]!;
    expect(revokeCall.bodyText).toBe(
      "Action=DeleteAccessKey&Version=2010-05-08&AccessKeyId=AKIAOLD1234567890&UserName=app-user",
    );
  });

  test("preserves the <accessKeyId>:<secret> format and defaults to the caller user", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({
      env: ADMIN_ENV,
      now: () => NOW.getTime(),
      fetch: () => ({ text: CREATE_RESPONSE }),
    });

    const adapter = await awsRotationAdapterFactory.create(
      { provider: "aws", environment: "production", key: "AWS_CREDENTIALS" },
      deps,
    );

    const created = await adapter.create("AKIAOLD1234567890:old-secret");
    expect(created.value).toBe("AKIANEW1234567890:new+secret&more");
    expect(fetchCalls[0]!.bodyText).toBe("Action=CreateAccessKey&Version=2010-05-08");
  });

  test("maps IAM authentication errors to an auth error with a permissions hint", async () => {
    const { deps } = createFakeRotateDeps({
      env: ADMIN_ENV,
      fetch: () => ({
        status: 403,
        text: `<ErrorResponse><Error><Code>AccessDenied</Code><Message>User is not authorized to perform iam:CreateAccessKey</Message></Error></ErrorResponse>`,
      }),
    });

    const adapter = await awsRotationAdapterFactory.create(
      { provider: "aws", environment: "production", key: "AWS_CREDENTIALS" },
      deps,
    );

    let error: unknown;
    try {
      await adapter.create("AKIAOLD1234567890:old-secret");
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(RotationError);
    expect((error as RotationError).code).toBe("AUTH");
    expect((error as RotationError).message).toContain("iam:CreateAccessKey");
    expect((error as RotationError).hint).toContain("iam:DeleteAccessKey");
  });

  test("treats an already-deleted access key as revoked", async () => {
    const { deps } = createFakeRotateDeps({
      env: ADMIN_ENV,
      fetch: () => ({
        status: 404,
        text: `<ErrorResponse><Error><Code>NoSuchEntity</Code><Message>The Access Key does not exist.</Message></Error></ErrorResponse>`,
      }),
    });
    const adapter = await awsRotationAdapterFactory.create(
      { provider: "aws", environment: "production", key: "AWS_CREDENTIALS" },
      deps,
    );

    await expect(
      adapter.revoke("AKIAOLD1234567890:old-secret", {
        value: "",
        oldCredentialLabel: "",
        newCredentialLabel: "",
      }),
    ).resolves.toBeUndefined();
  });

  test("rejects unsupported credential formats before calling AWS", async () => {
    const { deps, fetchCalls } = createFakeRotateDeps({ env: ADMIN_ENV });
    const adapter = await awsRotationAdapterFactory.create(
      { provider: "aws", environment: "production", key: "AWS_CREDENTIALS" },
      deps,
    );

    await expect(adapter.create("just-a-secret")).rejects.toThrow(
      "Unsupported AWS credential format",
    );
    expect(fetchCalls).toHaveLength(0);
  });

  test("requires admin credentials", async () => {
    const { deps } = createFakeRotateDeps();
    await expect(
      awsRotationAdapterFactory.create(
        { provider: "aws", environment: "production", key: "AWS_CREDENTIALS" },
        deps,
      ),
    ).rejects.toThrow("AWS admin credentials not found");
  });
});
