import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfigDir } from "@repo/auth";
import { desktopApprovalDirectory, inspectDesktopApprovalEndpoint } from "../lib/desktop-socket";
import {
  type ApprovalPrompt,
  type ApprovalRequest,
  ApprovalGate,
  type PromptAnswer,
  snapshotRequest,
} from "./approval";
import { PromptBusyError } from "./approval-errors";
import { createDesktopApprovalPrompt, desktopApprovalMac } from "./desktop-approval";
import type { PassTerms } from "./job-pass";

function request(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    command: ["npm", "run", "test"],
    cwd: "/work/app",
    projectId: "proj_123",
    environment: "development",
    folder: "db",
    scope: "server",
    credentialSource: "session",
    allowDangerousEnvDump: false,
    timeoutSeconds: 120,
    keyNames: ["API_KEY", "DATABASE_URL"],
    ...overrides,
  };
}

interface FakeDesktop {
  dir: string;
  socketPath: string;
  token: string;
  requests: Array<Record<string, any>>;
  close(): Promise<void>;
}

async function startDesktop(
  onRequest: (request: Record<string, any>, socket: Socket, token: string) => void,
  options: { token?: string; dirMode?: number; skipToken?: boolean } = {},
): Promise<FakeDesktop> {
  const root = mkdtempSync(join(tmpdir(), "relic-desktop-test-"));
  const dir = join(root, "desktop");
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, options.dirMode ?? 0o700);
  const token = options.token ?? randomBytes(32).toString("hex");
  if (!options.skipToken) {
    writeFileSync(join(dir, "token"), `${token}\n`, { mode: 0o600 });
    chmodSync(join(dir, "token"), 0o600);
  }
  const socketPath = join(dir, "approval.sock");
  const requests: Array<Record<string, any>> = [];
  const server: Server = createServer((socket) => {
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const parsed = JSON.parse(buffer.slice(0, newline));
      requests.push(parsed);
      onRequest(parsed, socket, token);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  return {
    dir,
    socketPath,
    token,
    requests,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function respond(socket: Socket, token: string, id: string, decision: string) {
  socket.end(
    `${JSON.stringify({
      v: 1,
      type: "decision",
      id,
      decision,
      mac: desktopApprovalMac(token, id, decision),
    })}\n`,
  );
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    text: "An AI agent asked Relic to run a command with decrypted secrets.",
    allowSession: true,
    timeoutMs: 5_000,
    signal: new AbortController().signal,
    request: snapshotRequest(request()),
    sessionTtlMs: 15 * 60_000,
    ...overrides,
  };
}

function fallbackPrompt(answer: PromptAnswer = "deny") {
  const calls: number[] = [];
  const prompt: ApprovalPrompt = {
    kind: "fallback",
    async ask() {
      calls.push(1);
      return answer;
    },
  };
  return { prompt, calls };
}

describe("desktop approval channel", () => {
  test("signs decisions with the MAC format the desktop app expects", () => {
    const token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    expect(desktopApprovalMac(token, "abc", "allow-once")).toBe(
      "7b79696d9bdb41f3c557c1ce2cdd2737a60d4d4e81281eb6dbc9c9cb60f516c3",
    );
    expect(desktopApprovalMac(token, "abc", "allow-once", 3)).toBe(
      "9978dbb5323489849f203d02e1eece0c730406af0cefad985c6c0626b955a2a8",
    );
    expect(desktopApprovalMac(token, "abc", "allow-once", 4)).toBe(
      "ac434af5c7834c2aa7bc7d01a9070d6bbd65bcbfdd0e2db4712d9e14a0918f80",
    );
  });

  test("sends the structured request with key names and accepts a signed allow", async () => {
    const desktop = await startDesktop((req, socket, token) => {
      respond(socket, token, req.id, "allow-once");
    });
    try {
      const { prompt, calls } = fallbackPrompt();
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: desktop.dir,
        fallback: prompt,
      });
      expect(desktopPrompt.kind).toBe("desktop app");
      expect(await desktopPrompt.ask(input())).toBe("allow-once");
      expect(calls).toHaveLength(0);
      expect(desktop.requests).toHaveLength(1);
      const sent = desktop.requests[0]!;
      expect(sent.v).toBe(1);
      expect(sent.type).toBe("approval");
      expect(sent.token).toBe(desktop.token);
      expect(sent.request).toMatchObject({
        command: ["npm", "run", "test"],
        cwd: "/work/app",
        projectId: "proj_123",
        environment: "development",
        folder: "db",
        scope: "server",
        credentialSource: "session",
        allowDangerousEnvDump: false,
        timeoutSeconds: 120,
        keyNames: ["API_KEY", "DATABASE_URL"],
        allowSession: true,
        sessionTtlMs: 15 * 60_000,
        timeoutMs: 5_000,
      });
    } finally {
      await desktop.close();
    }
  });

  test("sends the reviewed keys only when the request has them", async () => {
    const desktop = await startDesktop((req, socket, token) => {
      respond(socket, token, req.id, "allow-once");
    });
    try {
      const prompt = createDesktopApprovalPrompt({ directory: desktop.dir, fallback: null });
      await prompt.ask(input());
      await prompt.ask(input({ request: snapshotRequest(request({ keys: ["API_KEY"] })) }));
      expect(desktop.requests[0]!.request).not.toHaveProperty("keys");
      expect(desktop.requests[1]!.request.keys).toEqual(["API_KEY"]);
      expect(desktop.requests[1]!.v).toBe(1);
    } finally {
      await desktop.close();
    }
  });

  test("sends lease and output with version 3 and a version 3 signature", async () => {
    const settings = { lease: "15m", output: "redacted-tail" as const };
    const answer = (socket: Socket, token: string, id: string, macVersion: number) =>
      socket.end(
        `${JSON.stringify({
          v: 3,
          type: "decision",
          id,
          decision: "allow-once",
          mac: desktopApprovalMac(token, id, "allow-once", macVersion),
        })}\n`,
      );
    for (const macVersion of [3, 1]) {
      const desktop = await startDesktop((req, socket, token) =>
        answer(socket, token, req.id, macVersion),
      );
      try {
        const prompt = createDesktopApprovalPrompt({ directory: desktop.dir, fallback: null });
        const asked = prompt.ask(input({ request: snapshotRequest(request(settings)) }));
        if (macVersion === 3) expect(await asked).toBe("allow-once");
        else await expect(asked).rejects.toThrow("failed authentication");
        expect(desktop.requests[0]!.v).toBe(3);
        expect(desktop.requests[0]!.request).toMatchObject(settings);
      } finally {
        await desktop.close();
      }
    }
  });

  test("sends a job pass with version 4, and to the system dialog when the app is too old", async () => {
    const pass: PassTerms = {
      projectId: "proj_123",
      cwd: "/work/app",
      minutes: 30,
      runs: 10,
      endsOnSleep: true,
      reviewed: false,
      policyCommit: null,
      entries: [
        {
          rule: 1,
          command: ["bun", "test"],
          environment: "development",
          keys: ["DATABASE_URL"],
          selection: { kind: "keys", bindings: [] },
          fingerprint: "",
          lease: "15m",
        },
      ],
    };
    const ask = async (decision: string | null, macVersion = 4) => {
      const desktop = await startDesktop((req, socket, token) => {
        if (decision === null) return void socket.end();
        const mac = desktopApprovalMac(token, req.id, decision, macVersion);
        socket.end(`${JSON.stringify({ v: 4, type: "decision", id: req.id, decision, mac })}\n`);
      });
      const { prompt: fallback, calls } = fallbackPrompt("allow-once");
      try {
        const prompt = createDesktopApprovalPrompt({ directory: desktop.dir, fallback });
        const answer = await prompt
          .ask(input({ request: undefined, pass, allowSession: false }))
          .catch((err: Error) => err.message);
        return { answer, fallbacks: calls.length, sent: desktop.requests[0]! };
      } finally {
        await desktop.close();
      }
    };
    const allowed = await ask("allow-once");
    expect(allowed).toMatchObject({ answer: "allow-once", fallbacks: 0 });
    expect(allowed.sent).toMatchObject({ v: 4, type: "pass" });
    expect(allowed.sent.request).toBeUndefined();
    expect(allowed.sent.pass).toEqual({
      cwd: "/work/app",
      projectId: "proj_123",
      commands: [
        {
          command: ["bun", "test"],
          environment: "development",
          keys: ["DATABASE_URL"],
          lease: "15m",
        },
      ],
      minutes: 30,
      runs: 10,
      endsOnSleep: true,
      reviewed: false,
      timeoutMs: 5_000,
    });
    expect((await ask("allow-once", 1)).answer).toContain("failed authentication");
    expect((await ask("allow-session")).answer).toContain("unknown approval decision");
    expect(await ask(null)).toMatchObject({ answer: "allow-once", fallbacks: 1 });
  });

  test("shows the settings in the system dialog when the app is too old for them", async () => {
    // An app that doesn't know the version closes the connection without a window.
    const desktop = await startDesktop((_req, socket) => socket.end());
    try {
      const { prompt, calls } = fallbackPrompt("allow-once");
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: desktop.dir,
        fallback: prompt,
      });
      const leased = input({ request: snapshotRequest(request({ lease: "15m" })) });
      expect(await desktopPrompt.ask(leased)).toBe("allow-once");
      expect(calls).toHaveLength(1);
      await expect(desktopPrompt.ask(input())).rejects.toThrow();
      expect(calls).toHaveLength(1);
    } finally {
      await desktop.close();
    }
  });

  test("does not take the directory from the environment", () => {
    const previous = process.env.RELIC_DESKTOP_APPROVAL_DIR;
    process.env.RELIC_DESKTOP_APPROVAL_DIR = "/tmp/other-listener";
    try {
      expect(desktopApprovalDirectory()).toBe(join(getConfigDir(), "desktop"));
    } finally {
      if (previous === undefined) delete process.env.RELIC_DESKTOP_APPROVAL_DIR;
      else process.env.RELIC_DESKTOP_APPROVAL_DIR = previous;
    }
  });

  test("maps allow-session, deny and timeout decisions", async () => {
    for (const decision of ["allow-session", "deny", "timeout"] as const) {
      const desktop = await startDesktop((req, socket, token) => {
        respond(socket, token, req.id, decision);
      });
      try {
        const desktopPrompt = createDesktopApprovalPrompt({
          directory: desktop.dir,
          fallback: null,
        });
        expect(await desktopPrompt.ask(input())).toBe(decision);
      } finally {
        await desktop.close();
      }
    }
  });

  test("refuses a response whose MAC, id or decision is wrong", async () => {
    const desktop = await startDesktop((req, socket, token) => {
      socket.end(
        `${JSON.stringify({
          v: 1,
          type: "decision",
          id: req.id,
          decision: "allow-once",
          mac: "00".repeat(32),
        })}\n`,
      );
      void token;
    });
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: desktop.dir,
        fallback: null,
      });
      await expect(desktopPrompt.ask(input())).rejects.toThrow("failed authentication");
    } finally {
      await desktop.close();
    }

    const otherId = await startDesktop((req, socket, token) => {
      respond(socket, token, "not-the-request-id", "allow-once");
    });
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: otherId.dir,
        fallback: null,
      });
      await expect(desktopPrompt.ask(input())).rejects.toThrow("unexpected approval response");
    } finally {
      await otherId.close();
    }
  });

  test("fails closed when the app sends an unknown decision or closes", async () => {
    const unknown = await startDesktop((req, socket, token) => {
      respond(socket, token, req.id, "approve-forever");
    });
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: unknown.dir,
        fallback: null,
      });
      await expect(desktopPrompt.ask(input())).rejects.toThrow("unknown approval decision");
    } finally {
      await unknown.close();
    }

    const closed = await startDesktop((_req, socket) => socket.destroy());
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: closed.dir,
        fallback: null,
      });
      await expect(desktopPrompt.ask(input())).rejects.toThrow();
    } finally {
      await closed.close();
    }
  });

  test("falls back to the current prompt when the app is not running", async () => {
    const missingDir = join(tmpdir(), `relic-desktop-missing-${randomBytes(4).toString("hex")}`);
    const { prompt, calls } = fallbackPrompt("allow-once");
    const desktopPrompt = createDesktopApprovalPrompt({
      directory: missingDir,
      fallback: prompt,
    });
    expect(desktopPrompt.kind).toBe("fallback");
    expect(await desktopPrompt.ask(input())).toBe("allow-once");
    expect(calls).toHaveLength(1);
  });

  test("treats an unsafe directory or missing token as unavailable", async () => {
    const worldReadable = await startDesktop(
      (req, socket, token) => {
        respond(socket, token, req.id, "allow-once");
      },
      { dirMode: 0o755 },
    );
    try {
      expect(inspectDesktopApprovalEndpoint(worldReadable.dir)).toBeNull();
      const { prompt, calls } = fallbackPrompt("deny");
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: worldReadable.dir,
        fallback: prompt,
      });
      expect(await desktopPrompt.ask(input())).toBe("deny");
      expect(calls).toHaveLength(1);
      expect(worldReadable.requests).toHaveLength(0);
    } finally {
      await worldReadable.close();
    }

    const noToken = await startDesktop(
      (req, socket, token) => respond(socket, token, req.id, "allow-once"),
      { skipToken: true },
    );
    try {
      const { prompt, calls } = fallbackPrompt("deny");
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: noToken.dir,
        fallback: prompt,
      });
      expect(await desktopPrompt.ask(input())).toBe("deny");
      expect(calls).toHaveLength(1);
    } finally {
      await noToken.close();
    }
  });

  test("maps a busy app to the gate's busy refusal", async () => {
    const desktop = await startDesktop((req, socket, token) => {
      respond(socket, token, req.id, "busy");
    });
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: desktop.dir,
        fallback: null,
      });
      await expect(desktopPrompt.ask(input())).rejects.toBeInstanceOf(PromptBusyError);
      const gate = new ApprovalGate({ mode: "ask", prompt: desktopPrompt });
      expect(await gate.authorize(request())).toMatchObject({
        approved: false,
        reason: "busy",
      });
    } finally {
      await desktop.close();
    }
  });

  test("stops waiting when the request is cancelled", async () => {
    const desktop = await startDesktop(() => {
      // Never answer.
    });
    try {
      const desktopPrompt = createDesktopApprovalPrompt({
        directory: desktop.dir,
        fallback: null,
      });
      const controller = new AbortController();
      const pending = desktopPrompt.ask(input({ signal: controller.signal }));
      await Bun.sleep(20);
      controller.abort();
      expect(await pending).toBe("deny");
    } finally {
      await desktop.close();
    }
  });
});
