import { afterEach, describe, expect, test } from "bun:test";
import { PASSKEY_PRF_INPUT } from "@repo/crypto/unlock";
import { getPasskeyPrf, passkeyCreateOptions, readPrfOutput } from "./passkey-unlock";

const output = new Uint8Array(32).fill(7);
const saved = { window: globalThis.window, credentials: navigator.credentials };

function browser(get?: (options: CredentialRequestOptions) => Promise<unknown>) {
  Object.assign(globalThis, {
    window: {
      isSecureContext: true,
      PublicKeyCredential: get && class {},
      location: { hostname: "relic.test" },
    },
  });
  Object.defineProperty(navigator, "credentials", { configurable: true, value: { get } });
}

const credential = (results: unknown) => ({
  id: "AQID",
  getClientExtensionResults: () => results,
});

afterEach(() => {
  Object.assign(globalThis, { window: saved.window });
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: saved.credentials,
  });
});

describe("passkey output", () => {
  test("asks the site's passkeys, with verification, for the one input", async () => {
    let asked: PublicKeyCredentialRequestOptions | undefined;
    browser(async (options) => {
      asked = options.publicKey;
      return credential({ prf: { results: { first: output.buffer } } });
    });
    expect(await getPasskeyPrf([{ credentialId: "AQID", transports: "internal,hybrid" }])).toEqual({
      status: "ok",
      credentialId: "AQID",
      prfOutput: output,
    });
    expect(asked).toMatchObject({
      rpId: "relic.test",
      userVerification: "required",
      extensions: { prf: { eval: { first: PASSKEY_PRF_INPUT } } },
      allowCredentials: [
        { type: "public-key", id: new Uint8Array([1, 2, 3]), transports: ["internal", "hybrid"] },
      ],
    });
  });

  test("tells an unsupported passkey, a closed prompt and a failure apart", async () => {
    browser(async () => credential({}));
    expect(await getPasskeyPrf()).toEqual({ status: "unsupported" });
    for (const [name, status] of [
      ["NotAllowedError", "cancelled"],
      ["AbortError", "cancelled"],
      ["NotSupportedError", "unsupported"],
      ["SecurityError", "failed"],
    ] as const) {
      browser(async () => {
        throw new DOMException("synthetic", name);
      });
      expect(await getPasskeyPrf()).toEqual({ status });
    }
    browser();
    expect(await getPasskeyPrf()).toEqual({ status: "unsupported" });
  });

  test("refuses an output of another length", () => {
    expect(readPrfOutput({ prf: { results: { first: new ArrayBuffer(48) } } })).toBeNull();
    expect(readPrfOutput({ prf: { enabled: true } })).toBeNull();
    expect(readPrfOutput({ prf: { results: { first: output } } })).toEqual(output);
  });

  test("a new passkey is asked for its output, not only for support", () => {
    expect(passkeyCreateOptions).toEqual({
      extensions: { prf: { eval: { first: PASSKEY_PRF_INPUT } } },
    } as never);
  });
});
