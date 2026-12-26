import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertDesktopAllowed,
  type ConsentAction,
  consentAuth,
  consentMac,
  type ConsentOptions,
  DesktopConsentError,
  type DesktopFlags,
  desktopMode,
  guardedMode,
  MAX_CONSENT_MESSAGE_BYTES,
  MAX_TICKET_INPUT_BYTES,
  needsTerminalMessage,
  readTicket,
  requestDesktopConsent,
} from "./desktop-consent";
import type { JsonErrorCode } from "./json";

const TICKET = "fedcba9876543210".repeat(4);
const ACTION: ConsentAction = {
  kind: "vault.reveal",
  itemId: "11111111-1111-4111-8111-111111111111",
  field: "password",
  revision: 3,
};
const ACTION_TEXT = JSON.stringify(ACTION);

type Sent = Record<string, any>;
type Handler = (request: Sent, socket: Socket, app: FakeApp) => void;

interface FakeApp {
  dir: string;
  token: string;
  connections: number;
  lines: string[];
  setToken(token: string): void;
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function temporaryDirectory(): string {
  const root = mkdtempSync(join(tmpdir(), "relic-consent-test-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function startApp(
  handler: Handler,
  onConnection?: (socket: Socket, app: FakeApp) => void,
): Promise<FakeApp> {
  const dir = join(temporaryDirectory(), "desktop");
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, 0o700);
  const app: FakeApp = {
    dir,
    token: "",
    connections: 0,
    lines: [],
    setToken(token) {
      app.token = token;
      writeFileSync(join(dir, "token"), `${token}\n`);
      chmodSync(join(dir, "token"), 0o600);
    },
  };
  app.setToken(randomBytes(32).toString("hex"));
  const open = new Set<Socket>();
  const server: Server = createServer((socket) => {
    app.connections += 1;
    open.add(socket);
    socket.on("error", () => undefined);
    socket.on("close", () => open.delete(socket));
    if (onConnection) return onConnection(socket, app);
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const line = buffer.slice(0, newline);
      app.lines.push(line);
      handler(JSON.parse(line), socket, app);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(join(dir, "approval.sock"), resolve);
  });
  cleanups.unshift(async () => {
    for (const socket of open) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return app;
}

function answer(request: Sent, token: string, decision: string, overrides: Sent = {}): string {
  return `${JSON.stringify({
    v: 2,
    type: "consent-decision",
    id: request.id,
    decision,
    mac: consentMac(token, request.id, request.action, decision),
    ...overrides,
  })}\n`;
}

const ask = (app: { dir: string }, options: ConsentOptions = {}, action = ACTION) =>
  requestDesktopConsent(action, TICKET, { directory: app.dir, platform: "darwin", ...options });

/** Every refusal has a code, and its message holds none of the texts that must stay private. */
function expectRefusal(err: unknown, code: JsonErrorCode, ...secrets: string[]): void {
  expect(err).toBeInstanceOf(DesktopConsentError);
  const refusal = err as DesktopConsentError;
  expect(refusal.code).toBe(code);
  expect(refusal.message).not.toBe("");
  for (const secret of [TICKET, ACTION_TEXT, ...secrets]) {
    if (secret) expect(refusal.message).not.toContain(secret);
  }
}

async function refused(promise: Promise<unknown>, code: JsonErrorCode, ...secrets: string[]) {
  const err = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expectRefusal(err, code, ...secrets);
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (err) {
    return err;
  }
  return undefined;
}

describe("message authentication", () => {
  test("matches the test vector shared with the desktop app", () => {
    const token = "0123456789abcdef".repeat(4);
    const id = "0123456789abcdef".repeat(2);
    const digest = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
    expect(digest(ACTION_TEXT)).toBe(
      "a2b6d69522f46dfd49c8cc5d2e544ca772859398037068e1488e505021673c5f",
    );
    expect(digest(TICKET)).toBe("7b9d07f2404b102b3c62fede026097c5ab81668f18414abd8ea560cecb008006");
    expect(consentAuth(token, id, ACTION_TEXT, TICKET)).toBe(
      "53279a689339e4ca18cae414752548af3d60fb5b847554945b0f89c399ef9904",
    );
    expect(consentMac(token, id, ACTION_TEXT, "approve")).toBe(
      "36b9f52ef57f48b245d5914f90e380c8cf95f97558fb74daf345916b727c5b48",
    );
    expect(consentMac(token, id, ACTION_TEXT, "changed")).toBe(
      "4d523eb3a095031939258b06561d8eb138003c8e8b56b8145d9213d03f4f818e",
    );
    expect(consentMac(token, id, ACTION_TEXT, "ticket-rejected")).toBe(
      "f0191929451748f7c4405c348ac10eebd42c4afeb3511999fe7b1bbaef3e7609",
    );
  });
});

describe("requestDesktopConsent", () => {
  test("sends the action, the ticket and a proof, but not the token", async () => {
    const app = await startApp((request, socket, { token }) =>
      socket.end(answer(request, token, "approve")),
    );
    await ask(app);
    await ask(app);
    expect(app.lines).toHaveLength(2);
    const [first, second] = app.lines.map((line) => JSON.parse(line));
    expect(Object.keys(first).sort()).toEqual(["action", "auth", "id", "ticket", "type", "v"]);
    expect(first).toMatchObject({ v: 2, type: "consent", action: ACTION_TEXT, ticket: TICKET });
    expect(first.id).toMatch(/^[0-9a-f]{32}$/);
    expect(second.id).not.toBe(first.id);
    expect(first.auth).toBe(consentAuth(app.token, first.id, ACTION_TEXT, TICKET));
    expect(app.lines[0]).not.toContain(app.token);
  });

  test.each([
    ["ticket-rejected", "ticket_rejected"],
    ["changed", "review_changed"],
    ["unsupported", "desktop_unsupported"],
    ["busy", "approval_busy"],
    ["invalid", "approval_failed"],
    ["allow-once", "approval_failed"],
    ["constructor", "approval_failed"],
    ["", "approval_failed"],
  ] as const)("maps the decision %p to %s", async (decision, code) => {
    const app = await startApp((request, socket, { token }) =>
      socket.end(answer(request, token, decision)),
    );
    await refused(ask(app), code, app.token);
    expect(app.connections).toBe(1);
  });

  const other = "ab".repeat(16);
  const forged: Array<[string, (request: Sent, token: string) => string]> = [
    ["a wrong mac", (r, t) => answer(r, t, "approve", { mac: "00".repeat(32) })],
    ["a refusal with a wrong mac", (r, t) => answer(r, t, "changed", { mac: "00".repeat(32) })],
    ["a short mac", (r, t) => answer(r, t, "approve", { mac: "00" })],
    ["no mac", (r, t) => answer(r, t, "approve", { mac: undefined })],
    [
      "an uppercase mac",
      (r, t) =>
        answer(r, t, "approve", {
          mac: consentMac(t, r.id, r.action, "approve").toUpperCase(),
        }),
    ],
    [
      "a mac for another id",
      (r, t) => answer(r, t, "approve", { mac: consentMac(t, other, r.action, "approve") }),
    ],
    [
      "a mac for another action",
      (r, t) => answer(r, t, "approve", { mac: consentMac(t, r.id, "{}", "approve") }),
    ],
    [
      "a mac for another decision",
      (r, t) => answer(r, t, "approve", { mac: consentMac(t, r.id, r.action, "changed") }),
    ],
    ["a mac of another token", (r) => answer(r, "cd".repeat(32), "approve")],
    [
      "another id",
      (r, t) =>
        answer(r, t, "approve", { id: other, mac: consentMac(t, other, r.action, "approve") }),
    ],
    ["another version", (r, t) => answer(r, t, "approve", { v: 1 })],
    ["another type", (r, t) => answer(r, t, "approve", { type: "decision" })],
    ["a decision that is not a string", (r, t) => answer(r, t, "approve", { decision: true })],
    ["text that is not JSON", () => "synthetic-answer\n"],
    ["an empty line", () => "\n"],
    ["null", () => "null\n"],
    ["an array", () => "[]\n"],
    ["an answer over 4 KiB", (r, t) => answer(r, t, "approve", { padding: "x".repeat(4096) })],
  ];
  test.each(forged)("refuses %s", async (_name, build) => {
    const app = await startApp((request, socket, { token }) => socket.end(build(request, token)));
    await refused(ask(app), "approval_failed", app.token, "synthetic-answer");
    expect(app.connections).toBe(1);
  });

  test("reads only the first answer of a connection", async () => {
    const app = await startApp((request, socket, { token }) =>
      socket.end(answer(request, token, "changed") + answer(request, token, "approve")),
    );
    await refused(ask(app), "review_changed", app.token);
  });

  test("a close without an answer means an older app", async () => {
    const app = await startApp((_request, socket) => socket.destroy());
    await refused(ask(app), "desktop_unsupported", app.token);
    expect(app.connections).toBe(1);
  });

  test("an older app that closes in the middle of a long line is unsupported too", async () => {
    const app = await startApp(
      () => undefined,
      (socket) => socket.once("data", () => socket.destroy()),
    );
    const action = { kind: "env.share", padding: "x".repeat(900_000) };
    await refused(ask(app, {}, action), "desktop_unsupported", app.token);
  });

  test("asks once more, with a new id and the new token, after the app restarted", async () => {
    const next = randomBytes(32).toString("hex");
    const app = await startApp((request, socket, current) => {
      if (current.connections === 1) {
        current.setToken(next);
        socket.destroy();
      } else {
        socket.end(answer(request, current.token, "approve"));
      }
    });
    await ask(app);
    expect(app.connections).toBe(2);
    const [first, second] = app.lines.map((line) => JSON.parse(line));
    expect(second.id).not.toBe(first.id);
    expect(second.auth).toBe(consentAuth(next, second.id, ACTION_TEXT, TICKET));
  });

  test("a second close is final, even with another new token", async () => {
    const tokens: string[] = [];
    const app = await startApp((_request, socket, current) => {
      tokens.push(current.token);
      current.setToken(randomBytes(32).toString("hex"));
      socket.destroy();
    });
    await refused(ask(app), "desktop_unsupported", app.token, ...tokens);
    expect(app.connections).toBe(2);
  });

  test("an app that quit during the request is unavailable", async () => {
    const app = await startApp((_request, socket, current) => {
      rmSync(join(current.dir, "token"));
      socket.destroy();
    });
    await refused(ask(app), "desktop_unavailable", app.token);
    expect(app.connections).toBe(1);
  });

  test("stops waiting for an app that does not answer", async () => {
    const app = await startApp(() => undefined);
    await refused(ask(app, { answerTimeoutMs: 30 }), "desktop_unavailable", app.token);
    expect(app.connections).toBe(1);
  });

  test("is unavailable without an app, or with unsafe files, and sends nothing", async () => {
    await refused(ask({ dir: join(temporaryDirectory(), "desktop") }), "desktop_unavailable");

    const app = await startApp((request, socket, { token }) =>
      socket.end(answer(request, token, "approve")),
    );
    chmodSync(app.dir, 0o755);
    await refused(ask(app), "desktop_unavailable", app.token);
    chmodSync(app.dir, 0o700);
    chmodSync(join(app.dir, "token"), 0o644);
    await refused(ask(app), "desktop_unavailable", app.token);
    expect(app.connections).toBe(0);
  });

  test("is unavailable on another platform without a look at the directory", async () => {
    const options: ConsentOptions = {
      platform: "linux",
      get directory(): string {
        throw new Error("the directory was read");
      },
    };
    await refused(requestDesktopConsent(ACTION, TICKET, options), "desktop_unavailable");
  });

  test("refuses a malformed ticket before it connects", async () => {
    const app = await startApp(() => undefined);
    for (const ticket of ["", "synthetic-ticket", TICKET.toUpperCase(), `${TICKET}\n`]) {
      await refused(
        requestDesktopConsent(ACTION, ticket, { directory: app.dir, platform: "darwin" }),
        "invalid_option",
        ticket,
      );
    }
    expect(app.connections).toBe(0);
  });

  test("sends a line of exactly 1 MiB and nothing longer", async () => {
    const app = await startApp((request, socket, { token }) =>
      socket.end(answer(request, token, "approve")),
    );
    const padded = (length: number) => ({ kind: "env.share", padding: "x".repeat(length) });
    await ask(app, {}, padded(0));
    const room = MAX_CONSENT_MESSAGE_BYTES - Buffer.byteLength(`${app.lines[0]}\n`);
    await ask(app, {}, padded(room));
    expect(Buffer.byteLength(`${app.lines[1]}\n`)).toBe(MAX_CONSENT_MESSAGE_BYTES);
    await refused(ask(app, {}, padded(room + 1)), "approval_failed", app.token);
    expect(app.connections).toBe(2);
  });
});

describe("readTicket", () => {
  function stdin(chunks: Array<string | Uint8Array>, isTTY?: boolean) {
    return {
      isTTY,
      async *[Symbol.asyncIterator]() {
        yield* chunks;
      },
    };
  }
  const document = JSON.stringify({ ticket: TICKET });

  test("returns the ticket of a valid document", async () => {
    expect(await readTicket(stdin([document]))).toBe(TICKET);
    expect(await readTicket(stdin([Buffer.from(document.slice(0, 20)), document.slice(20)]))).toBe(
      TICKET,
    );
    expect(await readTicket(stdin([` { "ticket" : "${TICKET}" }\r\n`]))).toBe(TICKET);
    const padded = document.padEnd(MAX_TICKET_INPUT_BYTES, " ");
    expect(await readTicket(stdin([padded]))).toBe(TICKET);
  });

  test.each([
    ["an empty input", ""],
    ["more than 4 KiB", document.padEnd(MAX_TICKET_INPUT_BYTES + 1, " ")],
    ["text that is not JSON", "synthetic-input"],
    ["the bare ticket", TICKET],
    ["an array", `[${document}]`],
    ["an extra field", JSON.stringify({ ticket: TICKET, action: "synthetic" })],
    ["a repeated field", `{"ticket":"${TICKET}","ticket":"${TICKET}"}`],
    ["two documents", `${document}\n${document}`],
    ["a short ticket", JSON.stringify({ ticket: "abc123" })],
    ["a long ticket", JSON.stringify({ ticket: `${TICKET}0` })],
    ["an uppercase ticket", JSON.stringify({ ticket: TICKET.toUpperCase() })],
    ["a ticket that is not a string", JSON.stringify({ ticket: 12345 })],
  ])("refuses %s", async (_name, text) => {
    await refused(readTicket(stdin([text])), "invalid_option", text, TICKET.toUpperCase());
  });

  test("refuses a terminal without reading it", async () => {
    const terminal = {
      isTTY: true,
      [Symbol.asyncIterator](): AsyncIterator<string> {
        throw new Error("the terminal was read");
      },
    };
    await refused(readTicket(terminal), "invalid_option");
  });
});

describe("flags", () => {
  test("covers every combination", () => {
    const seen: Record<string, string> = {};
    for (let bits = 0; bits < 16; bits += 1) {
      const flags: DesktopFlags = {
        desktop: (bits & 8) !== 0,
        review: (bits & 4) !== 0,
        stdin: (bits & 2) !== 0,
        json: (bits & 1) !== 0,
      };
      const name = Object.entries(flags)
        .filter(([, on]) => on)
        .map(([flag]) => flag)
        .join(" ");
      try {
        seen[name] = desktopMode(flags);
      } catch (err) {
        expect(err).toBeInstanceOf(DesktopConsentError);
        seen[name] = (err as DesktopConsentError).code;
      }
    }
    expect(seen).toEqual({
      "": "terminal",
      json: "invalid_option",
      stdin: "invalid_option",
      "stdin json": "invalid_option",
      review: "invalid_option",
      "review json": "review",
      "review stdin": "invalid_option",
      "review stdin json": "invalid_option",
      desktop: "invalid_option",
      "desktop json": "approval_required",
      "desktop stdin": "invalid_option",
      "desktop stdin json": "desktop",
      "desktop review": "invalid_option",
      "desktop review json": "invalid_option",
      "desktop review stdin": "invalid_option",
      "desktop review stdin json": "invalid_option",
    });
    expect(desktopMode({})).toBe("terminal");
  });

  test("--json alone names the flags that the command has", () => {
    expect(() => desktopMode({ json: true })).toThrow("--json needs --review or --desktop.");
    expect(() => desktopMode({ json: true }, false)).toThrow("--json needs --desktop.");
  });

  test("a command that printed JSON before answers --json alone as a missing approval", () => {
    const refusal = thrown(() => guardedMode({ json: true }, "Removing protection"));
    expectRefusal(refusal, "approval_required");
    expect((refusal as Error).message).toBe(
      "Removing protection needs a person. Run this command in a terminal, or confirm it in Relic Desktop.",
    );
    // Every other combination is the same as for a command that never printed JSON.
    for (let bits = 0; bits < 16; bits += 1) {
      if (bits === 1) continue;
      const flags: DesktopFlags = {
        desktop: (bits & 8) !== 0,
        review: (bits & 4) !== 0,
        stdin: (bits & 2) !== 0,
        json: (bits & 1) !== 0,
      };
      const outcome = (check: () => string) => {
        try {
          return check();
        } catch (err) {
          return `${(err as DesktopConsentError).code}: ${(err as Error).message}`;
        }
      };
      expect(outcome(() => guardedMode(flags, "Removing protection"))).toBe(
        outcome(() => desktopMode(flags)),
      );
    }
    expect(needsTerminalMessage("Removing protection")).toBe(
      "Removing protection needs a person at an interactive terminal. Run this command yourself, or confirm it in Relic Desktop.",
    );
  });

  test("--desktop is refused in CI and with a token of a machine", () => {
    expect(() => assertDesktopAllowed({})).not.toThrow();
    expect(() => assertDesktopAllowed({ CI: "", RELIC_API_KEY: "" })).not.toThrow();
    for (const name of [
      "CI",
      "GITHUB_ACTIONS",
      "GITLAB_CI",
      "CIRCLECI",
      "JENKINS_URL",
      "BUILDKITE",
      "RELIC_API_KEY",
      "RELIC_SERVICE_TOKEN",
    ]) {
      const env = { [name]: "synthetic-value" };
      expectRefusal(
        thrown(() => assertDesktopAllowed(env)),
        "invalid_option",
        "synthetic-value",
      );
    }
  });
});
