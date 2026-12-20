import { expect, mock, test } from "bun:test";
import type { VaultRecord } from "../lib/vault-store";
import { handleBrowserFill } from "./browser-fill";

const extensionId = "b".repeat(32);
const caller = `chrome-extension://${extensionId}/`;
const origin = "https://accounts.example.test:8443";
const request = { method: "vault.fill", origin, documentId: "1a2b".repeat(8) };
const clock = Date.parse("2030-01-01T00:00:00Z");

function record(url: string | null = origin, fields: Record<string, string> = {}): VaultRecord {
  return {
    id: "synthetic-ref",
    revision: 1,
    updatedAt: 0,
    links: [],
    kind: "login",
    name: "Synthetic title",
    fields: { username: "tester", password: "synthetic-only", ...(url && { url }), ...fields },
  };
}

function frame(text: string) {
  const bytes = Buffer.from(text);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  return Buffer.concat([header, bytes]);
}

function answer(result: string, exitCode = 0) {
  return { exitCode, stdout: Buffer.from(result) };
}

type Deps = Parameters<typeof handleBrowserFill>[1];
function run(
  overrides: Partial<Deps> = {},
  args = [caller],
  data = frame(JSON.stringify(request)),
) {
  return handleBrowserFill(args, {
    extensionId,
    platform: "darwin",
    input: (async function* () {
      yield data;
    })(),
    list: async () => [record()],
    dialog: () => answer("0\n"),
    now: () => clock,
    ...overrides,
  });
}

test("only the configured fill caller on macOS can reach the vault", async () => {
  const list = mock(async () => [record()]);
  for (const args of [
    [],
    [`chrome-extension://${"a".repeat(32)}/`],
    [caller, "--extra"],
    [origin],
  ]) {
    expect(await run({ list }, args)).toBeNull();
  }
  for (const id of [undefined, "", "*", "q".repeat(32)]) {
    expect(await run({ list, extensionId: id }, [`chrome-extension://${id}/`])).toBeNull();
  }
  expect(await run({ list, platform: "linux" })).toBeNull();
  expect(list).not.toHaveBeenCalled();
});

test("the save-only ID cannot enable fill; stdout contains one generic denial", () => {
  const denial = Bun.spawnSync(
    [process.execPath, "--no-env-file", "../index.ts", "browser-fill", caller],
    {
      cwd: import.meta.dir,
      env: { RELIC_BROWSER_EXTENSION_ID: extensionId, RELIC_TELEMETRY: "false" },
      stdin: frame(JSON.stringify({ ...request, method: "vault.export", value: "synthetic" })),
      stderr: "pipe",
      stdout: "pipe",
    },
  );
  expect(denial.exitCode).toBe(1);
  expect(denial.stderr.length).toBe(0);
  expect(denial.stdout).toEqual(frame('{"ok":false}'));
});

test("one bounded fill request, canonical HTTPS origin, no arbitrary reads", async () => {
  const list = mock(async () => [record()]);
  const valid = frame(JSON.stringify(request));
  for (const bytes of [
    valid.subarray(0, -1),
    Buffer.concat([valid, valid]),
    frame("x".repeat(1025)),
    frame(`{"method":"vault.get",${JSON.stringify(request).slice(1)}`),
    ...[
      null,
      { method: "vault.fill", origin },
      { ...request, documentId: "invalid" },
      { ...request, id: "synthetic-ref" },
      ...["vault.save", "vault.get", "vault.list", "vault.export"].map((method) => ({
        ...request,
        method,
      })),
      ...[
        "http://example.test",
        "https://*.test",
        "https://u@example.test",
        "https://EXAMPLE.test:443",
        `${origin}/`,
        `${origin}/login`,
      ].map((origin) => ({ ...request, origin })),
    ].map((value) => frame(JSON.stringify(value))),
  ]) {
    expect(await run({ list }, [caller], bytes)).toBeNull();
  }
  expect(list).not.toHaveBeenCalled();
});

test("missing, HTTP, ambiguous and different origins never reach the chooser", async () => {
  const dialog = mock(() => answer("0"));
  const urls = [
    null,
    "",
    "//accounts.example.test:8443",
    "http://accounts.example.test:8443",
    "https://accounts.example.test",
    "https://accounts.example.test:9443",
    "https://example.test:8443",
    "https://sub.accounts.example.test:8443",
    "https://*.example.test:8443",
    "https://u@accounts.example.test:8443",
    "https:///accounts.example.test:8443",
    "blob:" + origin,
    `${origin}.other.test`,
  ];
  const list = async (): Promise<VaultRecord[]> => [
    ...urls.map((url) => record(url)),
    { ...record(), kind: "api" },
  ];
  expect(await run({ list, dialog })).toBeNull();
  expect(await run({ list: async () => [record(), record()], dialog })).toBeNull();
  expect(dialog).not.toHaveBeenCalled();
});

test("only exact matches appear on stdin; only the chosen pair returns", async () => {
  const selected = record("HTTPS://ACCOUNTS.example.test:8443/private/path", {
    username: "tester-2",
    password: "synthetic-second",
  });
  selected.name = 'Title "quoted" \\ \u202e';
  const list = async () => [record(), record(null, { username: "unmatched" }), selected];
  const dialog = mock((_argv: string[], _stdin: Uint8Array) => answer("1\n"));
  expect(await run({ list, dialog })).toEqual({
    username: "tester-2",
    password: "synthetic-second",
  });
  expect(dialog).toHaveBeenCalledTimes(1);
  const [argv, bytes] = dialog.mock.calls[0]!;
  const data = new TextDecoder().decode(bytes);
  expect(argv[0]).toBe("/usr/bin/osascript");
  for (const value of ["tester", "quoted", origin, "synthetic-second"]) {
    expect(argv.join(" ")).not.toContain(value);
  }
  expect(JSON.parse(data)).toMatchObject({ origin, documentId: request.documentId });
  expect(data).toContain("tester-2");
  expect(data).toContain("quoted");
  for (const value of [
    "unmatched",
    "synthetic-ref",
    "private/path",
    "synthetic-only",
    "synthetic-second",
    "\u202e",
  ]) {
    expect(data).not.toContain(value);
  }
});

test("default HTTPS ports normalize, but a single login still needs approval each time", async () => {
  const list = async () => [record("https://ACCOUNTS.example.test:443/path")];
  const data = frame(JSON.stringify({ ...request, origin: "https://accounts.example.test" }));
  const dialog = mock(() => answer("0"));
  for (let i = 0; i < 2; i++) {
    expect(await run({ list, dialog }, [caller], data)).toEqual({
      username: "tester",
      password: "synthetic-only",
    });
  }
  expect(dialog).toHaveBeenCalledTimes(2);
});

test("decline, unexpected output, unavailable dialog and store errors return no data", async () => {
  for (const result of [answer("DENY"), answer(""), answer("1"), answer("0\n1"), answer("0", 1)]) {
    expect(await run({ dialog: () => result })).toBeNull();
  }
  const fail = () => {
    throw new Error("synthetic-only");
  };
  expect(await run({ dialog: fail })).toBeNull();
  expect(await run({ list: fail })).toBeNull();
});

test("deny invalid expiry, expiry at the boundary and expiry during approval", async () => {
  const timed = (expires_at: string) => async () => [record(origin, { expires_at })];
  const dialog = mock(() => answer("0"));
  for (const expiry of [
    "invalid",
    new Date(clock).toISOString(),
    new Date(clock - 1).toISOString(),
  ]) {
    expect(await run({ list: timed(expiry), dialog })).toBeNull();
  }
  expect(dialog).not.toHaveBeenCalled();
  const list = timed(new Date(clock + 1).toISOString());
  let time = clock;
  expect(
    await run({
      list,
      now: () => time,
      dialog: () => {
        time++;
        return answer("0");
      },
    }),
  ).toBeNull();
  expect(await run({ list, dialog })).not.toBeNull();
});
