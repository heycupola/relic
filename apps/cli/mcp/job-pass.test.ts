import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endPasses, listPasses } from "../lib/agent-pass";
import {
  JobPasses,
  type PassRequest,
  PassRequestError,
  type PassRunRequest,
  resolvePassTerms,
  SLEEP_GAP_MS,
} from "./job-pass";
import type { ReceiptEnd, ReceiptPass } from "../lib/agent-receipt/receipt";
import { type AgentPolicy, parseAgentPolicy } from "./policy";

const MARK = "marked-argument-4821";
const TEST = ["bun", "test", `--token=${MARK}`];

function policy(first: Record<string, unknown> = {}): AgentPolicy {
  return parseAgentPolicy({
    project_id: "proj_1",
    profiles: { api: { environment: "staging", keys: { DB: "DATABASE_URL", PORT: "PORT" } } },
    agent: {
      commands: [
        {
          command: TEST,
          environment: "development",
          keys: ["DATABASE_URL", "stripe/SECRET_KEY"],
          ...first,
        },
        { command: ["bun", "dev"], profile: "api" },
        { command: ["env"], environment: "development", keys: ["DATABASE_URL"] },
      ],
    },
  } as never);
}

const where = { projectId: "proj_1", cwd: "/work/fono", reviewed: false };
const request = (change: Partial<PassRequest> = {}): PassRequest => ({
  commands: [{ command: TEST }],
  minutes: 30,
  runs: 2,
  ...change,
});
const run = (change: Partial<PassRunRequest> = {}): PassRunRequest => ({
  projectId: "proj_1",
  cwd: "/work/fono",
  command: TEST,
  environment: "development",
  ...change,
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function memoryReceipts() {
  const written: { pass: ReceiptPass; end: ReceiptEnd | null }[] = [];
  return {
    written,
    append: async (pass: ReceiptPass, end: ReceiptEnd | null) => {
      written.push({ pass, end });
      return {} as never;
    },
  };
}

function book(tickMs = 60_000, receipts = memoryReceipts()) {
  const directory = mkdtempSync(join(tmpdir(), "relic-pass-test-"));
  const time = { wall: 1_000_000, steady: 500 };
  const passes = new JobPasses({
    receipts,
    directory,
    tickMs,
    clock: { wall: () => time.wall, steady: () => time.steady },
  });
  cleanups.push(() => {
    passes.end("closed");
    rmSync(directory, { recursive: true, force: true });
  });
  const advance = async (ms: number) => {
    // In steps, as the timer would see it.
    for (let left = ms; left > 0; left -= 10_000) {
      time.wall += Math.min(left, 10_000);
      time.steady += Math.min(left, 10_000);
      await passes.tick();
    }
  };
  const start = (change?: Partial<PassRequest>) =>
    passes.start(resolvePassTerms(request(change), policy(), where));
  return { directory, time, passes, receipts, advance, start };
}

describe("resolvePassTerms", () => {
  test("gives each command what its entry gives, or less", () => {
    const terms = resolvePassTerms(
      request({
        commands: [{ command: TEST, keys: ["stripe/SECRET_KEY"] }, { command: ["bun", "dev"] }],
      }),
      policy({ lease: "15m" }),
      where,
    );
    expect(
      terms.entries.map(({ rule, environment, keys }) => ({ rule, environment, keys })),
    ).toEqual([
      { rule: 1, environment: "development", keys: ["stripe/SECRET_KEY"] },
      { rule: 2, environment: "staging", keys: ["DATABASE_URL", "PORT"] },
    ]);
    expect(terms.entries[0]!.lease).toBe("15m");
    expect(terms.entries[0]!.selection).toEqual({
      kind: "keys",
      bindings: [{ folder: "stripe", key: "SECRET_KEY", as: "SECRET_KEY" }],
    });
    expect(terms.endsOnSleep).toBe(true);
  });

  test("refuses whatever is wider than the policy, and never repeats it", () => {
    const wider: Partial<PassRequest>[] = [
      { commands: [{ command: [...TEST, "--watch"] }] },
      { commands: [{ command: TEST, keys: ["DATABASE_URL", "STRIPE_KEY"] }] },
      { commands: [{ command: TEST, keys: ["SECRET_KEY"] }] },
      { commands: [{ command: TEST, keys: [] }] },
      { commands: [{ command: TEST }, { command: TEST }] },
      { commands: [{ command: ["env"] }] },
      { commands: [] },
      { commands: Array.from({ length: 11 }, () => ({ command: TEST })) },
      { minutes: 0 },
      { minutes: 481 },
      { minutes: 1.5 },
      { minutes: Number.NaN },
      { runs: 0 },
      { runs: 201 },
    ];
    for (const change of wider) {
      let message = "";
      try {
        resolvePassTerms(request(change), policy(), where);
      } catch (err) {
        expect(err).toBeInstanceOf(PassRequestError);
        message = (err as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(MARK);
    }
  });

  test("needs a policy, for this project and for the environment of a reviewed server", () => {
    const none: AgentPolicy = { projectId: "proj_1", rules: [] };
    expect(() => resolvePassTerms(request(), none, where)).toThrow(/relic.toml has none/);
    expect(() => resolvePassTerms(request(), policy(), { ...where, projectId: "proj_2" })).toThrow(
      /another project/,
    );
    expect(() =>
      resolvePassTerms(request(), policy(), { ...where, environment: "production" }),
    ).toThrow(/another environment/);
  });
});

describe("JobPasses", () => {
  test("covers the approved runs and no more", async () => {
    const { passes, start } = book();
    await start();
    const first = await passes.claim(run(), policy());
    expect(first?.runsLeft()).toBe(1);
    first!.done();
    first!.done();
    const second = await passes.claim(run({ environment: "Development" }), policy());
    // The last run is still going, so the pass is not over, but it has nothing left to give.
    expect(await passes.claim(run(), policy())).toBeNull();
    expect(second!.endedBy()).toBeNull();
    second!.done();
    expect(passes.current()).toBeNull();
    expect(passes.lastEnd()?.endedBy).toBe("runs");
    expect(second!.signal.aborted).toBe(true);
  });

  test("covers only the same command, place, project and kind of run", async () => {
    const { passes, start } = book();
    await start();
    for (const other of [
      run({ command: ["bun", "test"] }),
      run({ command: ["bun", "dev"], environment: "staging" }),
      run({ environment: "production" }),
      run({ cwd: "/work/other" }),
      run({ projectId: "proj_2" }),
      run({ keys: ["DATABASE_URL"] }),
    ]) {
      expect(await passes.claim(other, policy())).toBeNull();
    }
    expect(passes.current()?.runsLeft).toBe(2);
  });

  test("a changed policy entry is not covered anymore", async () => {
    const { passes, start } = book();
    await start();
    for (const change of [
      { keys: ["DATABASE_URL", "stripe/SECRET_KEY", "ADMIN_KEY"] },
      { keys: ["DATABASE_URL"] },
      { environment: "production" },
      { lease: "1h" },
      { output: "redacted-tail" },
    ]) {
      expect(await passes.claim(run(), policy(change))).toBeNull();
    }
    expect(await passes.claim(run(), { projectId: "proj_1", rules: [] })).toBeNull();
    expect(await passes.claim(run(), policy())).not.toBeNull();
  });

  test("a reviewed run needs keys of the pass under their own names", async () => {
    const { passes } = book();
    const reviewed = { ...where, reviewed: true };
    await passes.start(
      resolvePassTerms(
        request({ commands: [{ command: TEST }, { command: ["bun", "dev"] }], runs: 9 }),
        policy(),
        reviewed,
      ),
    );
    const claim = (change: Partial<PassRunRequest>) => passes.claim(run(change), policy());
    expect(await claim({ keys: ["DATABASE_URL"] })).not.toBeNull();
    expect(await claim({ keys: ["SECRET_KEY"], folder: "stripe" })).not.toBeNull();
    expect(await claim({ keys: ["SECRET_KEY"] })).toBeNull();
    expect(await claim({ keys: ["DATABASE_URL"], folder: "stripe" })).toBeNull();
    expect(await claim({ keys: ["DATABASE_URL", "ADMIN_KEY"] })).toBeNull();
    expect(await claim({})).toBeNull();
    const dev = { command: ["bun", "dev"], environment: "staging" };
    expect(await claim({ ...dev, keys: ["PORT"] })).not.toBeNull();
    // The profile renames this one.
    expect(await claim({ ...dev, keys: ["DATABASE_URL"] })).toBeNull();
  });

  test("ends by time and stops what still runs", async () => {
    const { passes, start, advance } = book();
    await start();
    const claim = await passes.claim(run(), policy());
    await advance(29 * 60_000);
    expect(claim!.remainingMs()).toBe(60_000);
    expect(claim!.signal.aborted).toBe(false);
    await advance(60_000);
    expect(claim!.signal.aborted).toBe(true);
    expect(claim!.endedBy()).toBe("time");
    expect(await passes.claim(run(), policy())).toBeNull();
  });

  test("turning the clock back doesn't give more time", async () => {
    const back = book();
    await back.start();
    back.time.wall -= 1;
    expect(back.passes.current()).toBeNull();

    const slowly = book();
    await slowly.start();
    slowly.time.steady += 30 * 60_000;
    expect(slowly.passes.current()).toBeNull();
    expect(slowly.passes.lastEnd()?.endedBy).toBe("time");
  });

  test("ends when the computer slept, unless the person approved otherwise", async () => {
    const { passes, start, time } = book();
    await start();
    time.wall += SLEEP_GAP_MS + 1;
    expect(await passes.claim(run(), policy())).toBeNull();
    expect(passes.lastEnd()?.endedBy).toBe("sleep");

    const awake = book();
    await awake.start({ endsOnSleep: false });
    awake.time.wall += 10 * 60_000;
    await awake.passes.tick();
    expect(awake.passes.current()).not.toBeNull();
    awake.time.wall += 20 * 60_000;
    expect(awake.passes.current()).toBeNull();
  });

  test("there is one pass at a time, and nothing extends it", async () => {
    const { passes, start } = book();
    await start();
    await expect(start({ minutes: 480, runs: 200 })).rejects.toThrow(PassRequestError);
    const { terms } = passes.current()!;
    expect(() => ((terms as { runs: number }).runs = 200)).toThrow();
    expect(() => (terms.entries as unknown[]).push({})).toThrow();
    expect(() => ((terms.entries[0] as { lease?: string }).lease = "24h")).toThrow();
  });

  test("the file shows no command, and changing it changes nothing", async () => {
    const { passes, start, directory } = book();
    const id = await start();
    const path = join(directory, `${id}.json`);
    const file = readFileSync(path, "utf8");
    expect(file).not.toContain(MARK);
    expect(file).not.toContain("bun");

    writeFileSync(
      path,
      file.replace('"runsLeft":2', '"runsLeft":200').replace('"maxRuns":2', '"maxRuns":200'),
    );
    writeFileSync(join(directory, "pass_0000000000000000.json"), file);
    (await passes.claim(run(), policy()))!.done();
    (await passes.claim(run(), policy()))!.done();
    expect(await passes.claim(run(), policy())).toBeNull();

    // A second server knows nothing of the pass, whatever the files say.
    const second = new JobPasses({ receipts: memoryReceipts(), directory });
    expect(second.current()).toBeNull();
    expect(await second.claim(run(), policy())).toBeNull();
  });

  test("the file comes back when somebody removes it", async () => {
    const { passes, start, directory } = book();
    const id = await start();
    rmSync(join(directory, `${id}.json`));
    await passes.tick();
    await passes.flush();
    expect(existsSync(join(directory, `${id}.json`))).toBe(true);
  });

  test("another process can end it, and waits for the command to stop", async () => {
    const directory = mkdtempSync(join(tmpdir(), "relic-pass-test-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    const passes = new JobPasses({ receipts: memoryReceipts(), directory, tickMs: 20 });
    const id = await passes.start(resolvePassTerms(request(), policy(), where));
    expect(await listPasses(directory)).toMatchObject([
      { id, runsLeft: 2, entries: [{ rule: 1, keys: ["DATABASE_URL", "stripe/SECRET_KEY"] }] },
    ]);
    const claim = await passes.claim(run(), policy());
    claim!.signal.addEventListener("abort", () => setTimeout(() => claim!.done(), 50));
    expect(await endPasses([id], directory, 2_000)).toEqual([{ id, ended: true }]);
    expect(claim!.endedBy()).toBe("ended");
    expect(readdirSync(directory)).toEqual([]);
    expect(await endPasses([id], directory, 50)).toEqual([{ id, ended: true }]);
    expect(readdirSync(directory)).toEqual([]);
  });

  test("writes a receipt for the approval and one for the end with its runs", async () => {
    const t = book();
    await t.start({ runs: 3 });
    expect(t.receipts.written).toHaveLength(1);
    expect(t.receipts.written[0]).toMatchObject({
      pass: { projectId: "proj_1", policyCommit: null, minutes: 30, runs: 3, endsOnSleep: true },
      end: null,
    });
    const first = (await t.passes.claim(run(), policy()))!;
    await t.advance(20_000);
    first.done({ exitCode: 1, signal: null, timedOut: false }, false);
    const second = (await t.passes.claim(run(), policy()))!;
    t.passes.end("ended");
    await Bun.sleep(5);
    expect(t.receipts.written).toHaveLength(1);
    second.done();
    await t.passes.flush();
    const { pass, end } = t.receipts.written[1]!;
    expect(pass).toEqual(t.receipts.written[0]!.pass);
    expect(end).toMatchObject({
      endedBy: "ended",
      runs: [
        { rule: 1, started: true, exitCode: 1, leaseDropped: false },
        { rule: 1, started: false, exitCode: null, leaseDropped: null },
      ],
    });
    expect(end!.runs[0]!.endedAt - end!.runs[0]!.startedAt).toBe(20_000);
    expect(JSON.stringify(t.receipts.written)).not.toContain(MARK);
    expect(JSON.stringify(t.receipts.written)).not.toContain("/work/fono");
  });

  test("without a receipt there is no pass, and two requests can't both start one", async () => {
    const receipts = memoryReceipts();
    const t = book(60_000, {
      ...receipts,
      append: () => Promise.reject(new Error("disk is full")),
    });
    await expect(t.start()).rejects.toThrow("could not write the receipt");
    expect(t.passes.current()).toBeNull();
    expect(readdirSync(t.directory)).toEqual([]);

    const other = book();
    const starts = await Promise.allSettled([other.start(), other.start()]);
    expect(starts.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    expect(other.receipts.written).toHaveLength(1);
  });

  test("the pass ends also when its last receipt can't be written", async () => {
    const receipts = memoryReceipts();
    const { append } = receipts;
    const t = book(60_000, {
      ...receipts,
      append: (pass, end) => (end ? Promise.reject(new Error("disk is full")) : append(pass, end)),
    });
    await t.start();
    await t.passes.close("ended", 1_000);
    expect(readdirSync(t.directory)).toEqual([]);
  });

  test("says when the server doesn't answer, and forgets a server that is gone", async () => {
    const { passes, start, directory } = book();
    const id = await start();
    expect(await endPasses([id], directory, 50)).toEqual([{ id, ended: false }]);
    // The next run finds the request too, without waiting for the timer.
    expect(await passes.claim(run(), policy())).toBeNull();
    await passes.flush();

    const gone = Bun.spawnSync(["true"]).pid;
    const file = {
      pid: gone,
      projectId: "p",
      entries: [],
      approvedAt: 1,
      endsAt: 9e15,
      maxRuns: 1,
      runsLeft: 1,
    };
    writeFileSync(join(directory, "pass_00000000000000aa.json"), JSON.stringify(file));
    writeFileSync(join(directory, "pass_00000000000000bb.json"), "{");
    writeFileSync(join(directory, "pass_00000000000000cc.end"), "");
    expect(await listPasses(directory)).toEqual([]);
    expect(readdirSync(directory)).toEqual([]);
  });
});
