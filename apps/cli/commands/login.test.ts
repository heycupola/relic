import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AuthNetworkError,
  type DeviceAuthCallbacks,
  type DeviceAuthResult,
  type DeviceAuthStatus,
  type DeviceCodeResponse,
  type Session,
} from "@repo/auth";
import { ConvexError } from "convex/values";
import { NetworkError } from "../lib/api";
import login, { type LoginDeps, type LoginOptions } from "./login";

const DEVICE_CODE = "synthetic-device-code";
const OLD_TOKEN = "synthetic-old-session";
const NEW_TOKEN = "synthetic-new-session";
const DENIED = { error: { code: "login_denied", message: "Authorization denied" } };
const EXPIRED = {
  error: { code: "login_expired", message: "The code expired. Run `relic login` again." },
};
const UNREACHABLE = {
  error: { code: "network", message: "Couldn't reach Relic (network error)." },
};

const CODE: DeviceCodeResponse = {
  device_code: DEVICE_CODE,
  user_code: "WDJBMJHT",
  verification_uri: "https://withrelic.com/oauth/authorize",
  verification_uri_complete: "https://withrelic.com/oauth/authorize?user_code=WDJB-MJHT",
  expires_in: 1800,
  interval: 5,
};

const storedSession: Session = {
  sessionToken: OLD_TOKEN,
  tokenType: "Bearer",
  expiresAt: Date.now() + 86_400_000,
};

const approve = async (callbacks: DeviceAuthCallbacks): Promise<DeviceAuthResult> => {
  callbacks.onCodeReceived?.(CODE);
  callbacks.onStatusChange?.("approved");
  return { success: true };
};

/** Ends the way the device flow does: the status first, then `onError`, then the result. */
const endWith =
  (status: DeviceAuthStatus, error: Error, code: DeviceCodeResponse | null = CODE) =>
  async (callbacks: DeviceAuthCallbacks): Promise<DeviceAuthResult> => {
    if (code) callbacks.onCodeReceived?.(code);
    callbacks.onStatusChange?.(status);
    callbacks.onError?.(error);
    return { success: false, error };
  };

async function run(options: LoginOptions, overrides: Partial<LoginDeps> = {}) {
  const unexpected = async () => {
    throw new Error("not expected here");
  };
  const exits: number[] = [];
  const deps: LoginDeps = {
    validateSession: async () => ({ isValid: false, isExpired: false, session: null }),
    isSessionAccepted: unexpected,
    startAuth: unexpected,
    startAuthWithoutBrowser: unexpected,
    dropOtherKey: async () => {},
    offerUnlock: unexpected,
    exit: async (code) => {
      exits.push(code);
      return undefined as never;
    },
    ...overrides,
  };
  let stdout = "";
  let stderr = "";
  const log = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    stdout += `${args.map(String).join(" ")}\n`;
  });
  const write = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    await login(options, deps);
  } finally {
    log.mockRestore();
    write.mockRestore();
  }
  return { exits, stdout, stderr };
}

/** Each line has to be a document of its own. */
const documents = (stdout: string): unknown[] =>
  stdout
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

const withSession = async () => ({ isValid: true, isExpired: false, session: storedSession });

describe("login --json", () => {
  test("prints the code and then the approval, one document per line", async () => {
    const before = Date.now();
    const { exits, stdout, stderr } = await run(
      { json: true },
      { startAuthWithoutBrowser: approve },
    );
    const [pending, done, ...rest] = documents(stdout) as [{ expiresAt: string }, unknown];
    const { expiresAt, ...code } = pending;
    expect(code).toEqual({
      status: "pending",
      userCode: "WDJB-MJHT",
      verificationUri: CODE.verification_uri,
      verificationUriComplete: CODE.verification_uri_complete,
    } as never);
    expect(new Date(expiresAt).toISOString()).toBe(expiresAt);
    expect(Date.parse(expiresAt)).toBeGreaterThanOrEqual(before + 1_800_000);
    expect(Date.parse(expiresAt)).toBeLessThanOrEqual(Date.now() + 1_800_000);
    expect(done).toEqual({ status: "logged_in" });
    expect(rest).toEqual([]);
    expect(stderr).toBe("");
    expect(exits).toEqual([]);
    expect(stdout).not.toContain(DEVICE_CODE);
  });

  test("asks the server about a stored session", async () => {
    const asked: string[] = [];
    const accepted = await run(
      { json: true },
      {
        validateSession: withSession,
        isSessionAccepted: async (token) => {
          asked.push(token);
          return true;
        },
      },
    );
    expect(asked).toEqual([OLD_TOKEN]);
    expect(accepted).toEqual({ exits: [], stdout: '{"status":"logged_in"}\n', stderr: "" });

    const refused = await run(
      { json: true },
      {
        validateSession: withSession,
        isSessionAccepted: async () => false,
        startAuthWithoutBrowser: approve,
      },
    );
    expect(documents(refused.stdout)).toMatchObject([
      { status: "pending" },
      { status: "logged_in" },
    ]);

    const unreachable = await run(
      { json: true },
      {
        validateSession: withSession,
        isSessionAccepted: async () => {
          throw new AuthNetworkError();
        },
      },
    );
    expect(documents(unreachable.stdout)).toEqual([UNREACHABLE]);
    expect(unreachable.exits).toEqual([1]);
  });

  test("ends in one error document with a code of its own for each failure", async () => {
    const forgotten = new ConvexError({
      code: "DEVICE_CODE_NOT_FOUND",
      message: "Device code not found",
    });
    const cases: Array<[LoginDeps["startAuthWithoutBrowser"], object]> = [
      [endWith("denied", new Error("Authorization denied by user")), DENIED],
      [endWith("expired", new Error("Device code expired")), EXPIRED],
      [endWith("error", forgotten, { ...CODE, expires_in: 0 }), EXPIRED],
      [
        endWith("error", forgotten),
        { error: { code: "failed", message: "Device code not found" } },
      ],
      [
        endWith("error", new NetworkError("Couldn't reach Relic (network error)."), null),
        UNREACHABLE,
      ],
      [
        endWith("error", new SyntaxError(`Unexpected token in ${NEW_TOKEN}`)),
        {
          error: {
            code: "network",
            message: "Couldn't reach Relic (the server's answer could not be read).",
          },
        },
      ],
      [
        endWith(
          "error",
          new ConvexError({
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests",
            retryAfterSeconds: 7,
          }),
          null,
        ),
        { error: { code: "rate_limited", message: "Too many requests", retryAfterSeconds: 7 } },
      ],
      [
        endWith("error", new Error(`Bad request: ${DEVICE_CODE}`)),
        { error: { code: "failed", message: "Couldn't log in." } },
      ],
      [
        endWith("error", Object.assign(new Error("ENOSPC: disk is full"), { syscall: "write" })),
        { error: { code: "failed", message: "ENOSPC: disk is full" } },
      ],
    ];
    for (const [startAuthWithoutBrowser, expected] of cases) {
      const { exits, stdout, stderr } = await run({ json: true }, { startAuthWithoutBrowser });
      expect(documents(stdout).at(-1)).toEqual(expected);
      expect(documents(stdout).filter((line) => "error" in (line as object))).toHaveLength(1);
      expect(stderr).toBe("");
      expect(exits).toEqual([1]);
    }
  });
});

describe("login", () => {
  test("says in plain words that the sign-in was denied or that the code expired", async () => {
    const cases: Array<[LoginDeps["startAuth"], string]> = [
      [endWith("denied", new Error("Authorization denied by user")), "Authorization denied\n"],
      [
        endWith("expired", new Error("Device code expired")),
        "The code expired. Run `relic login` again.\n",
      ],
      [endWith("error", new Error("socket closed")), "socket closed\n"],
    ];
    for (const [startAuth, message] of cases) {
      const { exits, stdout, stderr } = await run({}, { startAuth });
      expect(stdout).toContain("WDJB-MJHT");
      expect(stderr.endsWith(` ${message}`)).toBe(true);
      expect(exits).toEqual([1]);
    }
  });

  test("takes a stored session without a question to the server", async () => {
    const { exits, stdout, stderr } = await run({}, { validateSession: withSession });
    expect(stdout).toBe("");
    expect(stderr).toContain("Already logged in");
    expect(exits).toEqual([]);
  });
});

// The whole command against a server on this machine, with a home folder of its own.
describe.skipIf(process.platform === "win32")("relic login --json", () => {
  const CLI = resolve(import.meta.dir, "../index.ts");
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  type Poll = "pending" | "approved" | "denied" | "expired" | "down";

  function setup({ sessionStatus = 401, stored = false } = {}) {
    const state = { poll: "pending" as Poll, polls: 0, codes: 0, authorizations: [] as string[] };
    const failure = (code: string) =>
      Response.json({ status: "error", errorMessage: code, errorData: { code, message: code } });
    const success = (value: unknown) => Response.json({ status: "success", value });
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (new URL(request.url).pathname === "/api/auth/convex/token") {
          state.authorizations.push(request.headers.get("authorization") ?? "");
          return sessionStatus === 200
            ? Response.json({ token: "synthetic-jwt" })
            : new Response("no", { status: sessionStatus });
        }
        const { path } = (await request.json()) as { path: string };
        if (path === "deviceAuth:requestDeviceCode") {
          state.codes++;
          return success({ ...CODE, interval: 0.05 });
        }
        state.polls++;
        if (state.poll === "down") return new Response(DEVICE_CODE, { status: 503 });
        if (state.poll === "denied") return failure("DEVICE_AUTH_DENIED");
        if (state.poll === "expired") return failure("DEVICE_CODE_EXPIRED");
        if (state.poll === "pending") return failure("AUTHORIZATION_PENDING");
        return success({ session_token: NEW_TOKEN, token_type: "Bearer", expires_in: 86_400 });
      },
    });
    const home = mkdtempSync(join(tmpdir(), "relic-login-"));
    const configDir = join(home, ".config", "relic");
    const sessionFile = join(configDir, "session.json");
    mkdirSync(configDir, { recursive: true });
    if (stored) writeFileSync(sessionFile, JSON.stringify(storedSession));

    const url = server.url.origin;
    const child = Bun.spawn([process.execPath, CLI, "login", "--json"], {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        RELIC_SITE_URL: url,
        RELIC_CONVEX_URL: url,
        RELIC_CONVEX_SITE_URL: url,
        RELIC_TELEMETRY: "false",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    cleanups.push(() => {
      child.kill("SIGKILL");
      server.stop(true);
      rmSync(home, { recursive: true, force: true });
    });

    const output = { stdout: "", stderr: "" };
    const collect = async (name: "stdout" | "stderr") => {
      const decoder = new TextDecoder();
      for await (const chunk of child[name]) output[name] += decoder.decode(chunk);
    };
    const collected = Promise.all([collect("stdout"), collect("stderr")]);
    return {
      child,
      state,
      output,
      /** The code is printed while the command still runs, and the server was asked about it. */
      async untilWaiting() {
        while (state.polls < 2 || !output.stdout.includes("\n")) await Bun.sleep(10);
        expect(child.exitCode).toBeNull();
        expect(documents(output.stdout)).toMatchObject([{ status: "pending" }]);
      },
      async end() {
        const code = await child.exited;
        await collected;
        for (const secret of [DEVICE_CODE, OLD_TOKEN, NEW_TOKEN, "synthetic-jwt"]) {
          expect(output.stdout + output.stderr).not.toContain(secret);
          const log = join(configDir, "logs", "relic.log");
          if (existsSync(log)) expect(readFileSync(log, "utf-8")).not.toContain(secret);
        }
        return code;
      },
      session: () =>
        existsSync(sessionFile)
          ? (JSON.parse(readFileSync(sessionFile, "utf-8")) as Session)
          : null,
      sessionFiles: () => readdirSync(configDir).filter((name) => name.startsWith("session.json")),
    };
  }

  test("stores the session only after the approval, and replaces a refused one", async () => {
    const cli = setup({ stored: true, sessionStatus: 401 });
    await cli.untilWaiting();
    expect(cli.state.authorizations).toEqual([`Bearer ${OLD_TOKEN}`]);
    expect(cli.session()).toEqual(storedSession);
    cli.state.poll = "approved";
    expect(await cli.end()).toBe(0);
    expect(documents(cli.output.stdout)).toMatchObject([
      { status: "pending" },
      { status: "logged_in" },
    ]);
    expect(cli.session()).toEqual({
      sessionToken: NEW_TOKEN,
      tokenType: "Bearer",
      expiresAt: expect.any(Number),
    });
    expect(cli.sessionFiles()).toEqual(["session.json"]);
  }, 20_000);

  test("keeps a stored session that is accepted, or that nobody can be asked about", async () => {
    for (const [sessionStatus, code, expected] of [
      [200, 0, { status: "logged_in" }],
      [
        503,
        1,
        { error: { code: "network", message: "Couldn't reach Relic (the server answered 503)." } },
      ],
    ] as const) {
      const cli = setup({ stored: true, sessionStatus });
      expect(await cli.end()).toBe(code);
      expect(cli.output.stdout).toBe(`${JSON.stringify(expected)}\n`);
      expect(cli.state.codes).toBe(0);
      expect(cli.session()).toEqual(storedSession);
    }
  }, 20_000);

  test("stores nothing when the wait ends without an approval", async () => {
    for (const [poll, expected] of [
      ["denied", DENIED],
      ["expired", EXPIRED],
      [
        "down",
        { error: { code: "network", message: "Couldn't reach Relic (the server answered 503)." } },
      ],
    ] as const) {
      const cli = setup();
      await cli.untilWaiting();
      cli.state.poll = poll;
      expect(await cli.end()).toBe(1);
      expect(documents(cli.output.stdout)).toEqual([
        expect.objectContaining({ status: "pending" }),
        expected,
      ]);
      expect(cli.sessionFiles()).toEqual([]);
    }
  }, 30_000);

  test("a signal ends the wait and leaves the stored session as it was", async () => {
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      const cli = setup({ stored: true });
      await cli.untilWaiting();
      cli.child.kill(signal);
      expect(await cli.end()).not.toBe(0);
      expect(cli.child.signalCode).toBe(signal);
      expect(documents(cli.output.stdout)).toHaveLength(1);
      expect(cli.session()).toEqual(storedSession);
      expect(cli.sessionFiles()).toEqual(["session.json"]);
    }
  }, 20_000);
});

describe("login on a device that is locked", () => {
  test("drops the key of another account first, then offers to unlock", async () => {
    const steps: string[] = [];
    const { exits, stderr } = await run(
      {},
      {
        startAuth: approve,
        dropOtherKey: async () => {
          steps.push("drop");
        },
        offerUnlock: async () => {
          steps.push("offer");
        },
      },
    );
    expect(steps).toEqual(["drop", "offer"]);
    expect(stderr).toContain("Logged in");
    expect(exits).toEqual([]);
  });

  test("--json drops the key too, but asks nothing, and an error there is no failed login", async () => {
    let dropped = 0;
    const { exits, stdout } = await run(
      { json: true },
      {
        startAuthWithoutBrowser: approve,
        dropOtherKey: async () => {
          dropped++;
          throw new Error("offline");
        },
      },
    );
    expect(dropped).toBe(1);
    expect(documents(stdout).at(-1)).toEqual({ status: "logged_in" });
    expect(exits).toEqual([]);
  });
});
