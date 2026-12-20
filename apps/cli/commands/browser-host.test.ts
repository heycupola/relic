import { describe, expect, mock, test } from "bun:test";
import {
  type BrowserHostDeps,
  encodeFrame,
  handleBrowserHost,
  isAllowedInvocation,
  MAX_MESSAGE_BYTES,
  parseSaveRequest,
  readSingleFrame,
  resolveAllowedOrigin,
  type VaultInput,
} from "./browser-host";

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${EXTENSION_ID}/`;
const FAKE_VALUE = "fake-test-value-not-a-secret";
const FAKE_PASSWORD = "fake-test-password-not-real";

function frame(payload: Uint8Array | string, declaredLength?: number): Uint8Array {
  const bytes = typeof payload === "string" ? new TextEncoder().encode(payload) : payload;
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, declaredLength ?? bytes.length, true);
  out.set(bytes, 4);
  return out;
}

function jsonFrame(message: unknown): Uint8Array {
  return frame(JSON.stringify(message));
}

function source(...chunks: Uint8Array[]): AsyncIterable<Uint8Array> {
  return (async function* () {
    for (const chunk of chunks) yield chunk;
  })();
}

function trackedSource(...chunks: Uint8Array[]) {
  const state = { pulled: false };
  const iterable: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        next: async () => {
          state.pulled = true;
          const value = chunks[index++];
          return value ? { done: false, value } : { done: true, value: undefined };
        },
      };
    },
  };
  return { iterable, state };
}

const neverEnding: AsyncIterable<Uint8Array> = {
  [Symbol.asyncIterator]() {
    return {
      next: () => new Promise<IteratorResult<Uint8Array>>(() => {}),
      return: async () => ({ done: true, value: undefined }),
    };
  },
};

function encode(message: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(message));
}

const apiRequest = {
  method: "vault.save",
  item: { kind: "api", name: "Test API", fields: { value: FAKE_VALUE } },
};

const loginRequest = {
  method: "vault.save",
  item: {
    kind: "login",
    name: "Test Login",
    fields: { username: "tester", password: FAKE_PASSWORD, url: "https://example.test/login" },
  },
};

function deps(overrides: Partial<BrowserHostDeps> = {}): BrowserHostDeps {
  return {
    input: source(jsonFrame(apiRequest)),
    allowedExtensionId: EXTENSION_ID,
    save: mock(async () => ({ id: "record" })),
    timeoutMs: 1000,
    ...overrides,
  };
}

describe("framing", () => {
  test("encodeFrame writes a little-endian uint32 length prefix", () => {
    const out = encodeFrame({ ok: true });
    const body = JSON.stringify({ ok: true });
    expect(new DataView(out.buffer).getUint32(0, true)).toBe(body.length);
    expect(Array.from(out.subarray(0, 4))).toEqual([body.length, 0, 0, 0]);
    expect(new TextDecoder().decode(out.subarray(4))).toBe(body);
  });

  test("encodeFrame error responses carry only the code", () => {
    const out = encodeFrame({ ok: false, error: "save_failed" });
    expect(JSON.parse(new TextDecoder().decode(out.subarray(4)))).toEqual({
      ok: false,
      error: "save_failed",
    });
  });

  test("reads a frame split across chunks, including the header", async () => {
    const bytes = jsonFrame(apiRequest);
    const payload = await readSingleFrame(
      source(bytes.subarray(0, 2), bytes.subarray(2, 7), bytes.subarray(7)),
    );
    expect(new TextDecoder().decode(payload)).toBe(JSON.stringify(apiRequest));
  });

  test("rejects zero-length frames", async () => {
    await expect(readSingleFrame(source(frame("")))).rejects.toMatchObject({
      code: "invalid_frame",
    });
  });

  test("rejects declared length above the bound before reading the body", async () => {
    await expect(readSingleFrame(source(frame("x", MAX_MESSAGE_BYTES + 1)))).rejects.toMatchObject({
      code: "message_too_large",
    });
    await expect(readSingleFrame(source(frame("x", 0xffffffff)))).rejects.toMatchObject({
      code: "message_too_large",
    });
  });

  test("rejects oversized body against a custom bound", async () => {
    await expect(
      readSingleFrame(source(frame("x".repeat(33))), { maxBytes: 32 }),
    ).rejects.toMatchObject({ code: "message_too_large" });
  });

  test("rejects trailing bytes after the frame", async () => {
    const bytes = jsonFrame(apiRequest);
    const withTrailing = new Uint8Array(bytes.length + 1);
    withTrailing.set(bytes);
    await expect(readSingleFrame(source(withTrailing))).rejects.toMatchObject({
      code: "invalid_frame",
    });
  });

  test("rejects a second frame in the same chunk", async () => {
    const one = jsonFrame(apiRequest);
    const two = new Uint8Array(one.length * 2);
    two.set(one);
    two.set(one, one.length);
    await expect(readSingleFrame(source(two))).rejects.toMatchObject({ code: "invalid_frame" });
  });

  test("rejects chunks overflowing the buffer", async () => {
    const big = new Uint8Array(4 + 32 + 100);
    new DataView(big.buffer).setUint32(0, 32, true);
    await expect(readSingleFrame(source(big), { maxBytes: 32 })).rejects.toMatchObject({
      code: "invalid_frame",
    });
  });

  test("rejects truncated header and truncated body at EOF", async () => {
    await expect(readSingleFrame(source(new Uint8Array([5, 0])))).rejects.toMatchObject({
      code: "invalid_frame",
    });
    await expect(readSingleFrame(source(frame("abc", 10)))).rejects.toMatchObject({
      code: "invalid_frame",
    });
    await expect(readSingleFrame(source())).rejects.toMatchObject({ code: "invalid_frame" });
  });

  test("times out when no complete frame arrives", async () => {
    await expect(readSingleFrame(neverEnding, { timeoutMs: 20 })).rejects.toMatchObject({
      code: "timeout",
    });
  });
});

describe("origin allowlist", () => {
  test("accepts only well-formed extension IDs", () => {
    expect(resolveAllowedOrigin(EXTENSION_ID)).toBe(ORIGIN);
    for (const id of [
      undefined,
      "",
      "*",
      EXTENSION_ID.toUpperCase(),
      `${EXTENSION_ID}a`,
      EXTENSION_ID.slice(1),
      "qbcdefghijklmnopabcdefghijklmnop",
      `${EXTENSION_ID.slice(0, 31)}/`,
    ]) {
      expect(resolveAllowedOrigin(id)).toBeNull();
    }
  });

  test("requires the exact allowed origin", () => {
    expect(isAllowedInvocation([ORIGIN], ORIGIN)).toBe(true);
    for (const origin of [
      `chrome-extension://${EXTENSION_ID}`,
      `chrome-extension://${EXTENSION_ID}/x`,
      `CHROME-EXTENSION://${EXTENSION_ID}/`,
      ` ${ORIGIN}`,
      "chrome-extension://bbcdefghijklmnopabcdefghijklmnop/",
      `moz-extension://${EXTENSION_ID}/`,
      "https://example.test/",
      "",
    ]) {
      expect(isAllowedInvocation([origin], ORIGIN)).toBe(false);
    }
  });

  test("fails closed without an allowlist", () => {
    expect(isAllowedInvocation([ORIGIN], null)).toBe(false);
  });

  test("allows only Chrome's parent-window argument as an extra", () => {
    expect(isAllowedInvocation([ORIGIN, "--parent-window=12345"], ORIGIN)).toBe(true);
    expect(isAllowedInvocation([], ORIGIN)).toBe(false);
    expect(isAllowedInvocation([ORIGIN, "--parent-window="], ORIGIN)).toBe(false);
    expect(isAllowedInvocation([ORIGIN, "--verbose"], ORIGIN)).toBe(false);
    expect(isAllowedInvocation([ORIGIN, "--parent-window=1", "x"], ORIGIN)).toBe(false);
    expect(isAllowedInvocation(["--parent-window=1", ORIGIN], ORIGIN)).toBe(false);
  });

  test("rejected origin never reads stdin or saves", async () => {
    const { iterable, state } = trackedSource(jsonFrame(apiRequest));
    const save = mock(async () => undefined);
    const response = await handleBrowserHost(
      ["chrome-extension://bbcdefghijklmnopabcdefghijklmnop/"],
      {
        ...deps({ input: iterable, save }),
      },
    );
    expect(response).toEqual({ ok: false, error: "origin_not_allowed" });
    expect(state.pulled).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  test("missing allowlist env fails closed", async () => {
    const save = mock(async () => undefined);
    const response = await handleBrowserHost(
      [ORIGIN],
      deps({ allowedExtensionId: undefined, save }),
    );
    expect(response).toEqual({ ok: false, error: "origin_not_allowed" });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("message validation", () => {
  test("accepts an api item", () => {
    expect(parseSaveRequest(encode(apiRequest))).toEqual({
      kind: "api",
      name: "Test API",
      fields: { value: FAKE_VALUE },
    });
  });

  test("accepts a login item with and without url", () => {
    expect(parseSaveRequest(encode(loginRequest))).toEqual(loginRequest.item as VaultInput);
    const { url: _url, ...withoutUrl } = loginRequest.item.fields;
    const parsed = parseSaveRequest(
      encode({ ...loginRequest, item: { ...loginRequest.item, fields: withoutUrl } }),
    );
    expect(parsed).toEqual({ kind: "login", name: "Test Login", fields: withoutUrl });
    expect(Object.hasOwn(parsed.fields, "url")).toBe(false);
  });

  test("allows multi-line api values", () => {
    const value = "line-one\nline-two";
    const parsed = parseSaveRequest(
      encode({ ...apiRequest, item: { ...apiRequest.item, fields: { value } } }),
    );
    expect(parsed.fields).toEqual({ value });
  });

  const rejected: Array<[string, unknown]> = [
    ["non-object", "vault.save"],
    ["array", [apiRequest]],
    ["null", null],
    ["unknown method", { ...apiRequest, method: "vault.list" }],
    ["read method", { ...apiRequest, method: "vault.get" }],
    ["missing method", { item: apiRequest.item }],
    ["extra top-level field", { ...apiRequest, id: 1 }],
    [
      "prototype key",
      JSON.parse(
        `{"method":"vault.save","item":${JSON.stringify(apiRequest.item)},"__proto__":{}}`,
      ),
    ],
    ["missing item", { method: "vault.save" }],
    ["item array", { method: "vault.save", item: [] }],
    ["unknown kind", { ...apiRequest, item: { ...apiRequest.item, kind: "note" } }],
    ["extra item field", { ...apiRequest, item: { ...apiRequest.item, id: "x" } }],
    [
      "extra api field",
      {
        ...apiRequest,
        item: { ...apiRequest.item, fields: { value: "a", url: "https://a.test" } },
      },
    ],
    [
      "api with login fields",
      { ...apiRequest, item: { ...apiRequest.item, fields: { username: "u", password: "p" } } },
    ],
    [
      "login missing password",
      { ...loginRequest, item: { ...loginRequest.item, fields: { username: "u" } } },
    ],
    [
      "extra login field",
      {
        ...loginRequest,
        item: { ...loginRequest.item, fields: { ...loginRequest.item.fields, totp: "1" } },
      },
    ],
    ["non-string value", { ...apiRequest, item: { ...apiRequest.item, fields: { value: 123 } } }],
    ["empty value", { ...apiRequest, item: { ...apiRequest.item, fields: { value: "" } } }],
    ["whitespace value", { ...apiRequest, item: { ...apiRequest.item, fields: { value: "   " } } }],
    [
      "NUL in value",
      { ...apiRequest, item: { ...apiRequest.item, fields: { value: "a\u0000b" } } },
    ],
    [
      "oversized value",
      { ...apiRequest, item: { ...apiRequest.item, fields: { value: "a".repeat(8193) } } },
    ],
    ["empty name", { ...apiRequest, item: { ...apiRequest.item, name: "" } }],
    ["padded name", { ...apiRequest, item: { ...apiRequest.item, name: " name" } }],
    ["control char name", { ...apiRequest, item: { ...apiRequest.item, name: "a\nb" } }],
    ["oversized name", { ...apiRequest, item: { ...apiRequest.item, name: "a".repeat(129) } }],
    ["lone surrogate", { ...apiRequest, item: { ...apiRequest.item, name: "a\ud800b" } }],
    [
      "control char username",
      {
        ...loginRequest,
        item: { ...loginRequest.item, fields: { ...loginRequest.item.fields, username: "a\tb" } },
      },
    ],
    [
      "null url",
      {
        ...loginRequest,
        item: { ...loginRequest.item, fields: { ...loginRequest.item.fields, url: null } },
      },
    ],
    [
      "empty url",
      {
        ...loginRequest,
        item: { ...loginRequest.item, fields: { ...loginRequest.item.fields, url: "" } },
      },
    ],
    [
      "javascript url",
      {
        ...loginRequest,
        item: {
          ...loginRequest.item,
          fields: { ...loginRequest.item.fields, url: "javascript:alert(1)" },
        },
      },
    ],
    [
      "url with credentials",
      {
        ...loginRequest,
        item: {
          ...loginRequest.item,
          fields: { ...loginRequest.item.fields, url: "https://u:p@example.test" },
        },
      },
    ],
    [
      "relative url",
      {
        ...loginRequest,
        item: { ...loginRequest.item, fields: { ...loginRequest.item.fields, url: "/login" } },
      },
    ],
  ];

  for (const [label, message] of rejected) {
    test(`rejects ${label}`, () => {
      expect(() => parseSaveRequest(encode(message))).toThrow("invalid_message");
    });
  }

  test("rejects invalid JSON and invalid UTF-8", () => {
    expect(() => parseSaveRequest(new TextEncoder().encode("{"))).toThrow("invalid_message");
    expect(() => parseSaveRequest(new Uint8Array([0x7b, 0xff, 0x7d]))).toThrow("invalid_message");
  });

  test("returns a fresh object, not the parsed input", () => {
    const parsed = parseSaveRequest(encode(apiRequest));
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toEqual(["kind", "name", "fields"]);
  });
});

describe("save-only handling", () => {
  test("saves exactly once and returns only ok", async () => {
    const save = mock(async () => ({ id: "rec_1", secret: FAKE_VALUE }));
    const response = await handleBrowserHost([ORIGIN], deps({ save }));
    expect(response).toEqual({ ok: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({
      kind: "api",
      name: "Test API",
      fields: { value: FAKE_VALUE },
    });
  });

  test("saves a login item", async () => {
    const save = mock(async () => undefined);
    const response = await handleBrowserHost(
      [ORIGIN, "--parent-window=7"],
      deps({ input: source(jsonFrame(loginRequest)), save }),
    );
    expect(response).toEqual({ ok: true });
    expect(save).toHaveBeenCalledWith(loginRequest.item);
  });

  test("save failure returns a generic code without the error text", async () => {
    const save = mock(async () => {
      throw new Error(`boom ${FAKE_VALUE}`);
    });
    const response = await handleBrowserHost([ORIGIN], deps({ save }));
    expect(response).toEqual({ ok: false, error: "save_failed" });
    expect(new TextDecoder().decode(encodeFrame(response))).not.toContain(FAKE_VALUE);
  });

  test("invalid message never saves", async () => {
    const save = mock(async () => undefined);
    const response = await handleBrowserHost(
      [ORIGIN],
      deps({ input: source(jsonFrame({ ...apiRequest, method: "vault.list" })), save }),
    );
    expect(response).toEqual({ ok: false, error: "invalid_message" });
    expect(save).not.toHaveBeenCalled();
  });

  async function runHostProcess(args: string[], stdin: Uint8Array) {
    // The actual CLI must dispatch before banners, interactive prompts and telemetry.
    const proc = Bun.spawn(
      [process.execPath, `${import.meta.dir}/../index.ts`, "browser-host", ...args],
      {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: process.env.PATH ?? "",
          RELIC_BROWSER_EXTENSION_ID: EXTENSION_ID,
          RELIC_TELEMETRY: "false",
        },
      },
    );
    // Chrome sends native messages over a pipe. Bun's buffer-backed stdin can
    // reach EOF before the CLI reads the first frame on Linux.
    proc.stdin.write(stdin);
    await proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const bytes = new Uint8Array(stdout);
    const length = new DataView(bytes.buffer).getUint32(0, true);
    expect(bytes.length).toBe(4 + length);
    return { response: JSON.parse(new TextDecoder().decode(bytes.subarray(4))), stderr, exitCode };
  }

  test("runBrowserHost writes exactly one framed error for a foreign origin", async () => {
    const result = await runHostProcess(
      ["chrome-extension://bbcdefghijklmnopabcdefghijklmnop/"],
      jsonFrame(apiRequest),
    );
    expect(result.response).toEqual({ ok: false, error: "origin_not_allowed" });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain(FAKE_VALUE);
  });

  test("runBrowserHost rejects non-save methods without echoing input", async () => {
    const result = await runHostProcess(
      [ORIGIN],
      jsonFrame({ ...apiRequest, method: "vault.export" }),
    );
    expect(result.response).toEqual({ ok: false, error: "invalid_message" });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).not.toContain(FAKE_VALUE);
  });

  test("framing errors never save", async () => {
    const save = mock(async () => undefined);
    expect(
      await handleBrowserHost([ORIGIN], deps({ input: source(frame("x", 1 << 30)), save })),
    ).toEqual({ ok: false, error: "message_too_large" });
    expect(
      await handleBrowserHost([ORIGIN], deps({ input: neverEnding, timeoutMs: 20, save })),
    ).toEqual({ ok: false, error: "timeout" });
    expect(save).not.toHaveBeenCalled();
  });
});
