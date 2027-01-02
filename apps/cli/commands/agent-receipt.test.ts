import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadReceiptKey, type ReceiptKeychain } from "../lib/agent-receipt/key";
import {
  canonicalJson,
  type Receipt,
  type ReceiptEnd,
  type ReceiptPass,
  receiptFingerprint,
  signReceipt,
} from "../lib/agent-receipt/receipt";
import { devicePublicKey, readReceipts, ReceiptStore } from "../lib/agent-receipt/store";
import { verifyReceipts } from "../lib/agent-receipt/verify";
import { findPolicyCommit, loadAgentPolicy } from "../mcp/policy";
import { parseExport, renderReceipt, renderReceipts, toVerifyJson } from "./agent-receipt";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function folder(): string {
  const directory = mkdtempSync(join(tmpdir(), "relic-receipt-test-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function memoryKeychain(): ReceiptKeychain {
  let stored: string | null = null;
  return { get: async () => stored, set: async (value) => void (stored = value) };
}
const noKeychain: ReceiptKeychain = {
  get: () => Promise.reject(new Error("No keychain")),
  set: () => Promise.reject(new Error("No keychain")),
};

const pass = (n: number): ReceiptPass => ({
  id: `pass_${String(n).padStart(16, "0")}`,
  projectId: "proj_1",
  policyCommit: null,
  entries: [
    { rule: 2, environment: "development", keys: ["DATABASE_URL"], lease: "15m", output: null },
  ],
  approvedAt: 1_000,
  minutes: 30,
  runs: 5,
  endsOnSleep: true,
});
const end: ReceiptEnd = {
  endedAt: 9_000,
  endedBy: "agent",
  runs: [
    {
      rule: 2,
      keys: ["DATABASE_URL"],
      startedAt: 2_000,
      endedAt: 3_000,
      started: true,
      exitCode: 1,
      signal: null,
      timedOut: false,
      leaseDropped: true,
    },
  ],
};

async function chain(passes = 2, keychain = memoryKeychain()) {
  const directory = folder();
  const store = new ReceiptStore(directory, keychain);
  for (let n = 1; n <= passes; n++) {
    await store.append(pass(n), null);
    await store.append(pass(n), end);
  }
  const key = receiptFingerprint((await devicePublicKey(directory, keychain))!);
  const check = async (trusted = [key], whole = true) =>
    verifyReceipts(await readReceipts(directory), { trusted, whole });
  const path = (sequence: number) => join(directory, `${String(sequence).padStart(8, "0")}.json`);
  const change = (sequence: number, edit: (receipt: Receipt) => unknown) =>
    writeFileSync(
      path(sequence),
      JSON.stringify(edit(JSON.parse(readFileSync(path(sequence), "utf8")) as Receipt)),
    );
  return { directory, keychain, key, check, path, change, store };
}

const problems = (result: ReturnType<typeof verifyReceipts>) =>
  Object.fromEntries(
    result.checks
      .filter((check) => check.problems.length > 0)
      .map((check) => [check.sequence, check.problems]),
  );

describe("agent receipts", () => {
  test("a chain that nobody changed is fine", async () => {
    const t = await chain();
    const result = await t.check();
    expect(result).toMatchObject({ ok: true, keys: [t.key], open: [] });
    expect(result.checks).toHaveLength(4);
    if (process.platform !== "win32") expect(statSync(t.path(1)).mode & 0o777).toBe(0o600);
    expect(readdirSync(t.directory)).toHaveLength(4);
  });

  test("finds a changed, added, removed, moved or replaced receipt", async () => {
    const changed = await chain();
    changed.change(2, (receipt) => ({ ...receipt, end: { ...receipt.end, runs: [] } }));
    expect(problems(await changed.check())).toEqual({ 2: ["signature"], 3: ["link"] });

    const extra = await chain();
    extra.change(2, (receipt) => ({ ...receipt, note: "approved by a teammate" }));
    expect(problems(await extra.check())).toEqual({ 2: ["unreadable"] });

    const removed = await chain();
    rmSync(removed.path(2));
    expect(problems(await removed.check())).toEqual({ 3: ["gap"] });
    const first = await chain();
    rmSync(first.path(1));
    expect(problems(await first.check())).toEqual({ 2: ["gap", "pass"] });

    const moved = await chain();
    const second = readFileSync(moved.path(2));
    writeFileSync(moved.path(2), readFileSync(moved.path(4)));
    writeFileSync(moved.path(4), second);
    expect(problems(await moved.check())[2]).toContain("moved");
    expect(problems(await moved.check())[4]).toContain("moved");
  });

  test("a receipt that somebody else signed isn't trusted", async () => {
    const t = await chain();
    const foreign = (await loadReceiptKey(folder(), null, {
      create: true,
      keychain: memoryKeychain(),
    }))!;
    const other = await chain(1);
    const otherKey = (await devicePublicKey(other.directory, other.keychain))!;
    t.change(4, ({ signature: _signature, ...receipt }) =>
      signReceipt({ ...receipt, publicKey: otherKey }, foreign.privateKey),
    );
    expect(problems(await t.check())).toEqual({ 4: ["signature"] });
    // Signed in the right way, but not with the key of this computer.
    expect(problems(await other.check([t.key]))).toEqual({
      1: ["unknown_key"],
      2: ["unknown_key"],
    });
    expect((await other.check([t.key, other.key])).ok).toBe(true);
  });

  test("an end needs an approval with the same terms", async () => {
    const t = await chain(1);
    await t.store.append({ ...pass(7), runs: 1 }, null);
    await t.store.append({ ...pass(7), runs: 200 }, end);
    await t.store.append(pass(8), end);
    await t.store.append(pass(9), null);
    const result = await t.check();
    expect(problems(result)).toEqual({ 4: ["pass"], 5: ["pass"] });
    expect(result.open).toEqual([pass(9).id]);
  });

  test("several servers can write at the same time", async () => {
    const t = await chain(1);
    await Promise.all(
      [2, 3, 4, 5, 6].map((n) => new ReceiptStore(t.directory, t.keychain).append(pass(n), null)),
    );
    const result = await t.check();
    expect(result.ok).toBe(true);
    expect(result.checks).toHaveLength(7);
  });

  test("writes nothing behind a damaged receipt", async () => {
    const t = await chain(1);
    writeFileSync(t.path(2), "{");
    await expect(t.store.append(pass(2), null)).rejects.toThrow("damaged");
    expect(problems(await t.check())).toEqual({ 2: ["unreadable"] });
  });

  test("the key is in a file only without a keychain, and stays where it is", async () => {
    const t = await chain(1, noKeychain);
    expect(statSync(join(t.directory, "device-key.pem")).mode & 0o077).toBe(0);
    expect(await t.check()).toMatchObject({ ok: true });
    // A keychain that appears later doesn't change the key.
    await new ReceiptStore(t.directory, memoryKeychain()).append(pass(2), null);
    expect((await t.check()).ok).toBe(true);

    const inKeychain = await chain(1);
    await expect(
      new ReceiptStore(inKeychain.directory, noKeychain).append(pass(2), null),
    ).rejects.toThrow("No keychain");
    expect(readdirSync(inKeychain.directory)).toHaveLength(2);
  });

  test("an export can be a part of the chain, and its changes show", async () => {
    const t = await chain(3);
    const receipts = (await readReceipts(t.directory)).map(({ receipt }) => receipt!);
    const verify = (list: unknown[], trusted = [t.key]) =>
      verifyReceipts(parseExport(JSON.stringify({ receipts: list }))!, { trusted, whole: false });
    expect(verify(receipts).ok).toBe(true);
    expect(verify(receipts.slice(2, 4)).ok).toBe(true);
    expect(verify(receipts.slice(3)).ok).toBe(true);
    expect(verify(receipts, []).ok).toBe(false);
    expect(verify([...receipts].reverse()).ok).toBe(false);
    expect(verify([receipts[0], receipts[0]]).ok).toBe(false);
    expect(verify([receipts[0], { ...receipts[1], cliVersion: "9.9.9" }]).ok).toBe(false);
    expect(verify([null]).ok).toBe(false);
    for (const raw of ["", "null", "[]", '{"receipts":1}']) expect(parseExport(raw)).toBeNull();
    expect(toVerifyJson(verify(receipts, []), [])).toMatchObject({
      ok: false,
      receipts: 6,
      keys: [{ fingerprint: t.key, trusted: false }],
    });
  });

  test("shows the passes and the runs", () => {
    const receipt = (number: number, done: boolean) =>
      ({ pass: pass(number), end: done ? end : null }) as Receipt;
    const list = renderReceipts([receipt(1, false), receipt(1, true), receipt(2, false)], 61_000);
    expect(list).toHaveLength(3);
    expect(list[1]).toContain("no receipt");
    expect(list[2]).toContain("1 of 5");
    expect(list[2]).toContain("ended by the agent");
    const text = renderReceipt([receipt(1, false), receipt(1, true)]).join("\n");
    expect(text).toContain("Entry 2: development, DATABASE_URL, lease 15m");
    expect(text).toContain("exit 1");
  });

  test("canonical JSON has one form", () => {
    expect(canonicalJson({ b: [1, null, true], a: "é\n" })).toBe('{"a":"é\\n","b":[1,null,true]}');
    expect(() => canonicalJson({ a: 1.5 })).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
  });
});

test("names the commit of the policy only when the commit has this policy", async () => {
  const root = folder();
  const git = (...args: string[]) => {
    const names = ["-c", "user.name=Can Vardar", "-c", "user.email=can@cupola.example"];
    const result = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", ...names, ...args], {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
    return result.stdout.toString().trim();
  };
  const write = (key: string, comment = "") =>
    writeFileSync(
      join(root, "relic.toml"),
      `${comment}\nproject_id = "p"\n[[agent.commands]]\ncommand = ["bun", "test"]\nenvironment = "development"\nkeys = ["${key}"]\n`,
    );
  const commit = async () => findPolicyCommit(await loadAgentPolicy(root), root);
  write("A");
  expect(await commit()).toBeNull();
  git("init", "-q");
  expect(await commit()).toBeNull();
  git("add", ".");
  git("commit", "-qm", "policy");
  const hash = git("rev-parse", "HEAD");
  expect(hash).toMatch(/^[0-9a-f]{40}$/);
  git("commit", "-qm", "later", "--allow-empty");
  expect(await commit()).toBe(hash);
  write("A", "# the same rules");
  expect(await commit()).toBe(hash);
  write("B");
  expect(await commit()).toBeNull();
});
