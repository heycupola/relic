import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import type { Presence } from "@repo/auth";
import {
  type ApprovalPrompt,
  type ApprovalRequest,
  ApprovalGate,
  createMacOsPrompt,
  createTerminalPrompt,
  detectApprovalPrompt,
  type DialogRunner,
  formatApprovalRequest,
  formatPassRequest,
  MACOS_DIALOG_SCRIPT,
  MAX_PROMPT_CHARS,
  MAX_SESSION_TTL_MS,
  OSASCRIPT_PATH,
  parseApprovalMode,
  type PromptAnswer,
  type PromptInput,
  PromptUnavailableError,
  quoteForDisplay,
  type TerminalIo,
} from "./approval";
import type { PassTerms } from "./job-pass";

function request(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    command: ["npm", "run", "test"],
    cwd: "/work/app",
    projectId: "proj_123",
    environment: "development",
    folder: null,
    scope: null,
    credentialSource: "session",
    allowDangerousEnvDump: false,
    timeoutSeconds: 120,
    ...overrides,
  };
}

function fakePrompt(answers: Array<PromptAnswer | Error | "hang">) {
  const calls: PromptInput[] = [];
  const prompt: ApprovalPrompt = {
    kind: "fake",
    ask(input) {
      calls.push(input);
      const next = answers.shift() ?? "deny";
      if (next === "hang") return new Promise(() => undefined);
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(next);
    },
  };
  return { prompt, calls };
}

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    set: (value: number) => {
      now = value;
    },
  };
}

describe("parseApprovalMode", () => {
  test("accepts only the operator modes", () => {
    expect(parseApprovalMode("off")).toBe("off");
    expect(parseApprovalMode("ask")).toBe("ask");
    expect(parseApprovalMode("session")).toBe("session");
    for (const bad of ["", "ASK", "always", "yes", undefined, true, 1]) {
      expect(() => parseApprovalMode(bad)).toThrow("Invalid approval mode");
    }
  });
});

describe("quoteForDisplay", () => {
  test("keeps printable ASCII and escapes quotes and backslashes", () => {
    expect(quoteForDisplay('say "hi" \\ ok')).toBe('"say \\"hi\\" \\\\ ok"');
  });

  test("makes control, bidi, zero-width and homoglyph characters visible", () => {
    expect(quoteForDisplay("a\nb\tc\r")).toBe('"a\\nb\\tc\\r"');
    expect(quoteForDisplay("rm\u202Efdp.exe")).toBe('"rm\\u{202E}fdp.exe"');
    expect(quoteForDisplay("np\u200Bm")).toBe('"np\\u{200B}m"');
    expect(quoteForDisplay("\u0430ws")).toBe('"\\u{0430}ws"');
    expect(quoteForDisplay("\x1b[2J")).toBe('"\\u{001B}[2J"');
    expect(quoteForDisplay("\uD800")).toBe('"\\u{D800}"');
    expect(quoteForDisplay("\u{1F600}")).toBe('"\\u{1F600}"');
  });
});

describe("formatApprovalRequest", () => {
  const options = { allowSession: false, sessionTtlMs: MAX_SESSION_TTL_MS };

  test("shows every argument and context field without truncation", () => {
    const longArg = "x".repeat(900);
    const text = formatApprovalRequest(
      request({
        command: ["sh", "-c", longArg],
        folder: "database",
        scope: "server",
        environment: "production",
      }),
      options,
    );
    expect(text).toContain("Command (3 arguments, exact):");
    expect(text).toContain('  [0] "sh"');
    expect(text).toContain('  [1] "-c"');
    expect(text).toContain(`  [2] "${longArg}"`);
    expect(text).toContain('Working directory: "/work/app"');
    expect(text).toContain('Project ID: "proj_123"');
    expect(text).toContain('Environment: "production"');
    expect(text).toContain('Folder: "database"');
    expect(text).toContain('Scope: "server"');
    expect(text).toContain("Env-dump check: on");
    expect(text).toContain("not the code it loads");
    expect(text).not.toContain("WARNING");
  });

  test("distinguishes empty arguments and flags hidden characters", () => {
    const text = formatApprovalRequest(request({ command: ["node", "", "a\u200Bb"] }), options);
    expect(text).toContain('  [1] ""');
    expect(text).toContain('  [2] "a\\u{200B}b"');
    expect(text).toContain("WARNING: some values contain non-ASCII or invisible characters");
    expect(text).not.toContain("\u200B");
  });

  test("labels service-token projects and env-dump overrides", () => {
    const text = formatApprovalRequest(
      request({ projectId: null, credentialSource: "service-token", allowDangerousEnvDump: true }),
      options,
    );
    expect(text).toContain("Project ID: (bound to RELIC_SERVICE_TOKEN");
    expect(text).toContain("Credentials: RELIC_SERVICE_TOKEN");
    expect(text).toContain("Env-dump check: TURNED OFF by the operator");
    expect(text).toContain("Folder: (all)");
  });

  test("explains session reuse only when it is offered", () => {
    expect(formatApprovalRequest(request(), options)).not.toContain("Allow for session");
    expect(formatApprovalRequest(request(), { ...options, allowSession: true })).toContain(
      '"Allow for session" lets this exact request run again without asking for 15 min.',
    );
  });

  test("shows key names, never values, and says when they are not listed", () => {
    expect(
      formatApprovalRequest(request({ keyNames: ["API_KEY", "DATABASE_URL"] }), options),
    ).toContain('Key names: "API_KEY", "DATABASE_URL"');
    expect(formatApprovalRequest(request({ keyNames: [] }), options)).toContain(
      "Key names: (none)",
    );
    expect(formatApprovalRequest(request(), options)).toContain("Key names: (not listed)");
  });
});

describe("ApprovalGate (off)", () => {
  test("approves without prompting", async () => {
    const { prompt, calls } = fakePrompt([]);
    const gate = new ApprovalGate({ mode: "off", prompt });
    expect(gate.enabled).toBe(false);
    expect(await gate.authorize(request())).toEqual({ approved: true, reused: false });
    expect(calls).toHaveLength(0);
  });
});

describe("ApprovalGate (ask)", () => {
  test("prompts for every call and never offers session reuse", async () => {
    const { prompt, calls } = fakePrompt(["allow-once", "allow-once"]);
    const gate = new ApprovalGate({ mode: "ask", prompt });
    expect(await gate.authorize(request())).toEqual({ approved: true, reused: false });
    expect(await gate.authorize(request())).toEqual({ approved: true, reused: false });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.allowSession).toBe(false);
    expect(calls[0]!.text).toContain('  [0] "npm"');
  });

  test("fails closed on deny, timeout answer, errors and unavailable prompts", async () => {
    const cases: Array<[PromptAnswer | Error, string]> = [
      ["deny", "denied"],
      ["timeout", "timeout"],
      [new Error("boom"), "failed"],
      [new PromptUnavailableError(), "unavailable"],
      ["allow-session", "failed"],
      ["maybe" as PromptAnswer, "failed"],
    ];
    for (const [answer, reason] of cases) {
      const { prompt } = fakePrompt([answer]);
      const result = await new ApprovalGate({ mode: "ask", prompt }).authorize(request());
      expect(result).toMatchObject({ approved: false, reason });
      if (!result.approved) expect(result.message).toContain("The command was not run.");
    }
  });

  test("refuses when no trusted prompt exists", async () => {
    const result = await new ApprovalGate({ mode: "ask", prompt: null }).authorize(request());
    expect(result).toMatchObject({ approved: false, reason: "unavailable" });
  });

  test("times out a prompt that never answers and aborts it", async () => {
    const { prompt, calls } = fakePrompt(["hang"]);
    const gate = new ApprovalGate({ mode: "ask", prompt, timeoutMs: 15 });
    expect(await gate.authorize(request())).toMatchObject({ approved: false, reason: "timeout" });
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(calls[0]!.timeoutMs).toBe(15);
  });

  test("refuses cancelled requests before and during the prompt", async () => {
    const { prompt, calls } = fakePrompt(["hang"]);
    const gate = new ApprovalGate({ mode: "ask", prompt });

    const before = new AbortController();
    before.abort();
    expect(await gate.authorize(request(), before.signal)).toMatchObject({ reason: "cancelled" });
    expect(calls).toHaveLength(0);

    const during = new AbortController();
    const pending = gate.authorize(request(), during.signal);
    await Bun.sleep(1);
    during.abort();
    expect(await pending).toMatchObject({ approved: false, reason: "cancelled" });
    expect(calls[0]!.signal.aborted).toBe(true);
  });

  test("refuses requests too long to show in full instead of truncating", async () => {
    const { prompt, calls } = fakePrompt(["allow-once"]);
    const gate = new ApprovalGate({ mode: "ask", prompt });
    const result = await gate.authorize(
      request({ command: ["echo", "y".repeat(MAX_PROMPT_CHARS)] }),
    );
    expect(result).toMatchObject({ approved: false, reason: "invalid" });
    expect(calls).toHaveLength(0);
  });

  test("refuses malformed requests", async () => {
    const { prompt, calls } = fakePrompt(["allow-once", "allow-once", "allow-once"]);
    const gate = new ApprovalGate({ mode: "ask", prompt });
    for (const bad of [
      request({ cwd: "relative/dir" }),
      request({ command: [] }),
      request({ projectId: null }),
      request({ credentialSource: "service-token" }),
      request({ environment: "" }),
      request({ keyNames: ["ok", ""] }),
      request({ keyNames: "API_KEY" as unknown as string[] }),
    ]) {
      expect(await gate.authorize(bad)).toMatchObject({ approved: false, reason: "invalid" });
    }
    expect(calls).toHaveLength(0);
  });

  test("shows one prompt at a time and bounds the queue", async () => {
    const resolvers: Array<(answer: PromptAnswer) => void> = [];
    let active = 0;
    let maxActive = 0;
    const prompt: ApprovalPrompt = {
      kind: "fake",
      ask: () =>
        new Promise<PromptAnswer>((resolve) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          resolvers.push((answer) => {
            active -= 1;
            resolve(answer);
          });
        }),
    };
    const gate = new ApprovalGate({ mode: "ask", prompt, maxPending: 2 });
    const first = gate.authorize(request());
    const second = gate.authorize(request({ command: ["ls"] }));
    expect(await gate.authorize(request({ command: ["pwd"] }))).toMatchObject({
      reason: "busy",
    });
    await Bun.sleep(1);
    expect(resolvers).toHaveLength(1);
    resolvers[0]!("deny");
    expect(await first).toMatchObject({ reason: "denied" });
    await Bun.sleep(1);
    resolvers[1]!("allow-once");
    expect(await second).toEqual({ approved: true, reused: false });
    expect(maxActive).toBe(1);
  });
});

describe("ApprovalGate (session)", () => {
  test("reuses an approval for the same exact action until it expires", async () => {
    const time = clock();
    const { prompt, calls } = fakePrompt(["allow-session", "allow-once"]);
    const gate = new ApprovalGate({ mode: "session", prompt, now: time.now });

    expect(await gate.authorize(request())).toEqual({ approved: true, reused: false });
    expect(calls[0]!.allowSession).toBe(true);
    time.advance(MAX_SESSION_TTL_MS - 1);
    expect(await gate.authorize(request())).toEqual({ approved: true, reused: true });
    time.advance(1);
    expect(await gate.authorize(request())).toEqual({ approved: true, reused: false });
    expect(calls).toHaveLength(2);
  });

  test("never extends the window past 15 minutes", async () => {
    const time = clock();
    const { prompt, calls } = fakePrompt(["allow-session", "deny"]);
    const gate = new ApprovalGate({
      mode: "session",
      prompt,
      now: time.now,
      sessionTtlMs: 60 * 60_000,
    });
    await gate.authorize(request());
    time.advance(MAX_SESSION_TTL_MS);
    expect(await gate.authorize(request())).toMatchObject({ approved: false, reason: "denied" });
    expect(calls).toHaveLength(2);
  });

  test("does not reuse after the clock moves backwards", async () => {
    const time = clock();
    const { prompt, calls } = fakePrompt(["allow-session", "deny"]);
    const gate = new ApprovalGate({ mode: "session", prompt, now: time.now });
    await gate.authorize(request());
    time.advance(-1);
    expect(await gate.authorize(request())).toMatchObject({ approved: false });
    expect(calls).toHaveLength(2);
  });

  test("prompts again when any part of the action changes", async () => {
    const variants: Array<Partial<ApprovalRequest>> = [
      { command: ["npm", "run", "test "] },
      { command: ["npm", "run", "test", ""] },
      { command: ["npm", "run test"] },
      { cwd: "/work/other" },
      { projectId: "proj_456" },
      { environment: "production" },
      { environment: "Development" },
      { folder: "database" },
      { scope: "server" },
      { credentialSource: "api-key" },
      { allowDangerousEnvDump: true },
      { timeoutSeconds: 60 },
      { keyNames: ["API_KEY"] },
    ];
    for (const variant of variants) {
      const { prompt, calls } = fakePrompt(["allow-session", "deny"]);
      const gate = new ApprovalGate({ mode: "session", prompt, now: clock().now });
      await gate.authorize(request());
      expect(await gate.authorize(request(variant))).toMatchObject({ approved: false });
      expect(calls).toHaveLength(2);
    }
  });

  test("allow-once is not remembered", async () => {
    const { prompt, calls } = fakePrompt(["allow-once", "deny"]);
    const gate = new ApprovalGate({ mode: "session", prompt, now: clock().now });
    await gate.authorize(request());
    expect(await gate.authorize(request())).toMatchObject({ approved: false });
    expect(calls).toHaveLength(2);
  });

  test("never reuses service-token requests, whose project is not known locally", async () => {
    const { prompt, calls } = fakePrompt(["allow-session", "allow-once", "deny"]);
    const gate = new ApprovalGate({ mode: "session", prompt, now: clock().now });
    const tokenRequest = request({ projectId: null, credentialSource: "service-token" });
    expect(await gate.authorize(tokenRequest)).toMatchObject({ approved: false, reason: "failed" });
    expect(calls[0]!.allowSession).toBe(false);
    expect(await gate.authorize(tokenRequest)).toEqual({ approved: true, reused: false });
    expect(await gate.authorize(tokenRequest)).toMatchObject({ approved: false });
    expect(calls).toHaveLength(3);
  });

  test("keeps a bounded number of remembered actions", async () => {
    const answers: PromptAnswer[] = ["allow-session", "allow-session", "allow-session", "deny"];
    const { prompt, calls } = fakePrompt(answers);
    const time = clock();
    const gate = new ApprovalGate({ mode: "session", prompt, now: time.now, maxSessionEntries: 2 });
    await gate.authorize(request({ command: ["a"] }));
    await gate.authorize(request({ command: ["b"] }));
    await gate.authorize(request({ command: ["c"] }));
    expect(await gate.authorize(request({ command: ["c"] }))).toMatchObject({ reused: true });
    expect(await gate.authorize(request({ command: ["b"] }))).toMatchObject({ reused: true });
    expect(await gate.authorize(request({ command: ["a"] }))).toMatchObject({ approved: false });
    expect(calls).toHaveLength(4);
  });

  test("a queued duplicate reuses the approval granted while it waited", async () => {
    let release: (answer: PromptAnswer) => void = () => undefined;
    let asks = 0;
    const prompt: ApprovalPrompt = {
      kind: "fake",
      ask: () => {
        asks += 1;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    };
    const gate = new ApprovalGate({ mode: "session", prompt, now: clock().now });
    const first = gate.authorize(request());
    const second = gate.authorize(request());
    await Bun.sleep(1);
    release("allow-session");
    expect(await first).toEqual({ approved: true, reused: false });
    expect(await second).toEqual({ approved: true, reused: true });
    expect(asks).toBe(1);
  });
});

describe("createMacOsPrompt", () => {
  function runner(result: { exitCode: number | null; stdout: string }) {
    const calls: Array<{ argv: readonly string[]; stdin: string }> = [];
    const run: DialogRunner = async (argv, stdin) => {
      calls.push({ argv, stdin: new TextDecoder().decode(stdin) });
      return result;
    };
    return { run, calls };
  }

  const input = (overrides: Partial<PromptInput> = {}): PromptInput => ({
    text: 'Command:\n  [0] "deploy --token=hunter2"',
    allowSession: true,
    timeoutMs: 120_000,
    signal: new AbortController().signal,
    ...overrides,
  });

  test("runs a static script and sends the request only on stdin", async () => {
    const { run, calls } = runner({ exitCode: 0, stdout: "ALLOW_ONCE\n" });
    expect(await createMacOsPrompt(run).ask(input())).toBe("allow-once");
    expect(calls[0]!.argv).toEqual([OSASCRIPT_PATH, "-l", "JavaScript", "-e", MACOS_DIALOG_SCRIPT]);
    expect(calls[0]!.argv.join("\0")).not.toContain("hunter2");
    expect(JSON.parse(calls[0]!.stdin)).toEqual({
      text: input().text,
      allowSession: true,
      seconds: 120,
    });
  });

  test("maps dialog answers and fails on anything unexpected", async () => {
    const cases: Array<[string, PromptAnswer]> = [
      ["ALLOW_SESSION", "allow-session"],
      ["DENY", "deny"],
      ["TIMEOUT", "timeout"],
    ];
    for (const [stdout, answer] of cases) {
      expect(await createMacOsPrompt(runner({ exitCode: 0, stdout }).run).ask(input())).toBe(
        answer,
      );
    }
    await expect(
      createMacOsPrompt(runner({ exitCode: 0, stdout: "allow" }).run).ask(input()),
    ).rejects.toThrow();
    await expect(
      createMacOsPrompt(runner({ exitCode: 1, stdout: "ALLOW_ONCE" }).run).ask(input()),
    ).rejects.toThrow();
  });

  test("treats an answer that arrives after abort as a denial", async () => {
    const controller = new AbortController();
    const run: DialogRunner = async () => {
      controller.abort();
      return { exitCode: 0, stdout: "ALLOW_ONCE" };
    };
    expect(await createMacOsPrompt(run).ask(input({ signal: controller.signal }))).toBe("deny");
  });

  test("the dialog defaults to Deny and only offers session reuse when allowed", () => {
    expect(MACOS_DIALOG_SCRIPT).toContain('defaultButton: "Deny"');
    expect(MACOS_DIALOG_SCRIPT).toContain('cancelButton: "Deny"');
    expect(MACOS_DIALOG_SCRIPT).toContain(
      'input.allowSession && result.buttonReturned === "Allow for session"',
    );
  });
});

describe("job pass approval", () => {
  const terms = (change: Partial<PassTerms> = {}): PassTerms => ({
    projectId: "proj_123",
    cwd: "/work/app",
    minutes: 90,
    runs: 12,
    endsOnSleep: true,
    reviewed: false,
    policyCommit: null,
    entries: [
      {
        rule: 1,
        command: ["bun", "test", "np\u200Bm"],
        environment: "development",
        keys: ["DATABASE_URL", "stripe/SECRET_KEY"],
        selection: { kind: "keys", bindings: [] },
        fingerprint: "",
        lease: "15m",
      },
    ],
    ...change,
  });

  test("shows every command, key and limit", () => {
    const text = formatPassRequest(terms());
    for (const line of [
      "Ends after: 1 h 30 min",
      "Runs: 12 in total",
      "When this computer sleeps: the pass ends",
      '  [2] "np\\u{200B}m"',
      '  Environment: "development"',
      '  Key names: "DATABASE_URL", "stripe/SECRET_KEY"',
      "  Database lease: 15m.",
      "  MCP result: all output.",
      'Working directory: "/work/app"',
      "WARNING: some values contain non-ASCII",
    ]) {
      expect(text).toContain(line);
    }
    const other = formatPassRequest(terms({ endsOnSleep: false, reviewed: true }));
    expect(other).toContain("THE PASS STAYS ACTIVE");
    expect(other).toContain("exit status only");
  });

  test("asks in every mode that asks, and a session approval is no pass", async () => {
    for (const mode of ["ask", "session"] as const) {
      const { prompt, calls } = fakePrompt(["allow-once", "allow-once", "allow-session", "deny"]);
      const gate = new ApprovalGate({ mode, prompt });
      expect((await gate.authorizePass(terms())).approved).toBe(true);
      expect((await gate.authorizePass(terms())).approved).toBe(true);
      expect((await gate.authorizePass(terms())).approved).toBe(false);
      expect(await gate.authorizePass(terms())).toMatchObject({ reason: "denied" });
      expect(calls).toHaveLength(4);
      expect(calls[0]).toMatchObject({ allowSession: false, pass: { runs: 12 } });
      expect(calls[0]!.request).toBeUndefined();
    }
  });

  test("refuses without a prompt, with approval off, and when it can't show everything", async () => {
    for (const gate of [
      new ApprovalGate({ mode: "off" }),
      new ApprovalGate({ mode: "ask", prompt: null }),
    ]) {
      const result = await gate.authorizePass(terms());
      expect(result).toMatchObject({ approved: false, reason: "unavailable" });
    }
    const { prompt, calls } = fakePrompt(["allow-once"]);
    const long = { ...terms().entries[0]!, command: ["bun", "x".repeat(MAX_PROMPT_CHARS)] };
    const result = await new ApprovalGate({ mode: "ask", prompt }).authorizePass(
      terms({ entries: [long] }),
    );
    expect(result).toMatchObject({ approved: false, reason: "invalid" });
    expect(calls).toHaveLength(0);
  });

  test("the macOS dialog says that it is about a pass", async () => {
    let sent = "";
    const prompt = createMacOsPrompt(async (_argv, stdin) => {
      sent = new TextDecoder().decode(stdin);
      return { exitCode: 0, stdout: "ALLOW_ONCE\n" };
    });
    const { signal } = new AbortController();
    const pass = terms();
    expect(
      await prompt.ask({ text: "T", allowSession: false, timeoutMs: 1_000, signal, pass }),
    ).toBe("allow-once");
    expect(JSON.parse(sent)).toEqual({ text: "T", allowSession: false, pass: true, seconds: 1 });
  });

  test("a terminal needs the login password too, so an imitated one approves nothing", async () => {
    const answer = async (presence: Presence, typed = "allow\n") => {
      const input = new PassThrough();
      let checks = 0;
      const prompt = createTerminalPrompt(
        () => ({ input, output: new PassThrough(), close: () => undefined }),
        () => {
          checks++;
          return presence;
        },
      );
      input.write(typed);
      const result = await new ApprovalGate({ mode: "ask", prompt }).authorizePass(terms());
      return {
        approved: result.approved,
        reason: "reason" in result ? result.reason : null,
        checks,
      };
    };
    expect(await answer("confirmed")).toEqual({ approved: true, reason: null, checks: 1 });
    expect(await answer("refused")).toEqual({ approved: false, reason: "denied", checks: 1 });
    expect(await answer("unavailable")).toEqual({
      approved: false,
      reason: "unavailable",
      checks: 1,
    });
    expect(await answer("confirmed", "no\n")).toMatchObject({ approved: false, checks: 0 });
  });
});

describe("createTerminalPrompt", () => {
  function terminal() {
    const input = new PassThrough();
    const output = new PassThrough();
    let written = "";
    output.on("data", (chunk) => {
      written += chunk.toString();
    });
    let closed = false;
    const io: TerminalIo = {
      input,
      output,
      close: () => {
        closed = true;
      },
    };
    return { io, input, written: () => written, closed: () => closed };
  }

  const ask = (io: TerminalIo, allowSession: boolean, signal = new AbortController().signal) =>
    createTerminalPrompt(() => io).ask({ text: "REQUEST", allowSession, timeoutMs: 1000, signal });

  test("allows only on an exact typed answer", async () => {
    const replies: Array<[string, boolean, PromptAnswer]> = [
      ["allow\n", false, "allow-once"],
      ["  ALLOW \r\n", false, "allow-once"],
      ["session\n", true, "allow-session"],
      ["session\n", false, "deny"],
      ["y\n", true, "deny"],
      ["\n", true, "deny"],
    ];
    for (const [reply, allowSession, expected] of replies) {
      const t = terminal();
      const answer = ask(t.io, allowSession);
      t.input.write(reply);
      expect(await answer).toBe(expected);
      expect(t.written()).toContain("REQUEST");
      expect(t.closed()).toBe(true);
    }
  });

  test("denies on EOF, abort and oversized input", async () => {
    const eof = terminal();
    const eofAnswer = ask(eof.io, true);
    eof.input.end();
    expect(await eofAnswer).toBe("deny");

    const aborted = terminal();
    const controller = new AbortController();
    const abortAnswer = ask(aborted.io, true, controller.signal);
    controller.abort();
    expect(await abortAnswer).toBe("deny");
    expect(aborted.closed()).toBe(true);

    const flood = terminal();
    const floodAnswer = ask(flood.io, true);
    flood.input.write("a".repeat(1000));
    expect(await floodAnswer).toBe("deny");
  });

  test("a missing terminal makes the gate refuse as unavailable", async () => {
    const prompt = createTerminalPrompt(() => {
      throw new PromptUnavailableError();
    });
    const result = await new ApprovalGate({ mode: "ask", prompt }).authorize(request());
    expect(result).toMatchObject({ approved: false, reason: "unavailable" });
  });
});

describe("detectApprovalPrompt", () => {
  test("picks the macOS dialog, then a controlling terminal, else nothing", () => {
    expect(detectApprovalPrompt({ platform: "darwin", hasOsascript: () => true })?.kind).toBe(
      "macOS dialog",
    );
    expect(
      detectApprovalPrompt({
        platform: "darwin",
        hasOsascript: () => true,
        desktopAvailable: () => false,
      })?.kind,
    ).toBe("macOS dialog");
    expect(
      detectApprovalPrompt({
        platform: "darwin",
        hasOsascript: () => false,
        desktopAvailable: () => false,
      }),
    ).toBeNull();
    expect(detectApprovalPrompt({ platform: "linux", terminalAvailable: () => true })?.kind).toBe(
      "terminal",
    );
    expect(detectApprovalPrompt({ platform: "linux", terminalAvailable: () => false })).toBeNull();
    expect(detectApprovalPrompt({ platform: "win32", terminalAvailable: () => true })).toBeNull();
  });

  test("prefers the desktop app on macOS when it is running", () => {
    expect(
      detectApprovalPrompt({
        platform: "darwin",
        hasOsascript: () => true,
        desktopAvailable: () => true,
      })?.kind,
    ).toBe("desktop app");
    expect(
      detectApprovalPrompt({
        platform: "darwin",
        hasOsascript: () => false,
        desktopAvailable: () => true,
      })?.kind,
    ).toBe("desktop app");
  });
});
