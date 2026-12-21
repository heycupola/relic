import { mock } from "bun:test";
import type { ExecOptions, ExecResult } from "../push/types";
import type { RotationDeps } from "./types";

export interface RotateExecCall {
  command: string;
  args: string[];
  options?: ExecOptions;
}

export interface RotateFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText?: string;
  body?: unknown;
}

export function okExec(stdout = ""): ExecResult {
  return { exitCode: 0, stdout, stderr: "" };
}

export function failExec(stderr: string, exitCode = 1): ExecResult {
  return { exitCode, stdout: "", stderr };
}

export function createFakeRotateDeps(
  config: {
    env?: Record<string, string | undefined>;
    binaries?: Record<string, string>;
    exec?: (call: RotateExecCall) => ExecResult | undefined;
    fetch?: (
      call: RotateFetchCall,
    ) => { status?: number; body?: unknown; text?: string } | undefined;
    now?: () => number;
  } = {},
) {
  const execCalls: RotateExecCall[] = [];
  const fetchCalls: RotateFetchCall[] = [];

  const deps: RotationDeps = {
    fetch: mock(async (input: string | URL | Request, init?: RequestInit) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const bodyText = typeof init?.body === "string" ? init.body : undefined;
      let body: unknown;
      if (bodyText) {
        try {
          body = JSON.parse(bodyText);
        } catch {
          body = undefined;
        }
      }
      const call: RotateFetchCall = {
        url: String(input),
        method: init?.method ?? "GET",
        headers,
        bodyText,
        body,
      };
      fetchCalls.push(call);
      const response = config.fetch?.(call) ?? { status: 200, body: {} };
      const status = response.status ?? 200;
      if (response.text !== undefined) {
        return new Response(response.text, {
          status,
          headers: { "Content-Type": "application/xml" },
        });
      }
      return new Response(status === 204 ? null : JSON.stringify(response.body ?? {}), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch,
    exec: mock(async (command: string, args: string[], options?: ExecOptions) => {
      const call = { command, args, options };
      execCalls.push(call);
      return config.exec?.(call) ?? okExec();
    }),
    which: (command) => config.binaries?.[command] ?? null,
    env: config.env ?? {},
    cwd: "/work",
    homedir: "/home/dev",
    platform: "linux",
    readFile: async () => null,
    exists: async () => false,
    now: config.now,
  };

  return { deps, execCalls, fetchCalls };
}
