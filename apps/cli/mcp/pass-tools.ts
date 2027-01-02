import { realpathSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ReceiptStore } from "../lib/agent-receipt/store";
import { NO_PASSWORD_MESSAGE } from "../lib/cli";
import type { AgentTarget } from "./agent";
import type { ApprovalGate } from "./approval";
import {
  JobPasses,
  MAX_PASS_COMMANDS,
  MAX_PASS_MINUTES,
  MAX_PASS_RUNS,
  type PassRequest,
  PassRequestError,
  type PassTerms,
  resolvePassTerms,
} from "./job-pass";
import type { AgentPolicy } from "./policy";
import type { AgentDeps } from "./server";

const CLOSE_WAIT_MS = 5_000;

const reply = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});
const refusal = (text: string) => ({
  content: [{ type: "text" as const, text }],
  isError: true,
});

export const createPasses = (): JobPasses => new JobPasses({ receipts: new ReceiptStore() });

/** The pass ends with the client, also when a signal stops the server. */
export function endPassWithProcess(passes: JobPasses): void {
  const stop = (code: number) => {
    void passes.close("closed", CLOSE_WAIT_MS).finally(() => process.exit(code));
  };
  process.stdin.once("end", () => {
    if (passes.current()) stop(0);
  });
  for (const [signal, number] of [
    ["SIGHUP", 1],
    ["SIGINT", 2],
    ["SIGTERM", 15],
  ] as const) {
    process.once(signal, () => stop(128 + number));
  }
}

function describePass(pass: { id: string; terms: PassTerms; runsLeft: number; endsAt: number }) {
  const { terms } = pass;
  return {
    active: true,
    id: pass.id,
    endsAt: new Date(pass.endsAt).toISOString(),
    runsLeft: pass.runsLeft,
    endsOnSleep: terms.endsOnSleep,
    commands: terms.entries.map(({ command, environment, keys }) => ({
      command,
      environment,
      keys,
    })),
  };
}

export async function requestPass(
  request: PassRequest,
  gate: ApprovalGate,
  deps: AgentDeps,
  signal?: AbortSignal,
  target?: AgentTarget,
) {
  const { passes, loadPolicy } = deps;
  if (!passes || !loadPolicy) return refusal("Job passes are not available on this server.");
  if (deps.env.RELIC_SERVICE_TOKEN || deps.env.RELIC_API_KEY) {
    return refusal("A job pass needs a local login, without a service token or an API key.");
  }
  if (passes.current()) {
    return refusal(
      "There is an active job pass, and a pass can't be changed or extended. Use it, or end it with end-pass and ask for another one.",
    );
  }
  const authError = await deps.requireAuth();
  if (authError) return refusal(authError);
  if (!(await deps.canUnlock())) return refusal(NO_PASSWORD_MESSAGE);
  const projectId = target?.projectId ?? (await deps.resolveProjectId());
  if (!projectId) {
    return refusal("No relic.toml found. Ask the user to run `relic init` in this folder.");
  }

  let policy: AgentPolicy;
  try {
    policy = await loadPolicy();
  } catch {
    return refusal(
      "The agent policy in relic.toml is not valid, so there is no job pass. Ask the user to fix it.",
    );
  }
  try {
    const terms = resolvePassTerms(request, policy, {
      projectId,
      cwd: realpathSync(deps.cwd()),
      reviewed: target !== undefined,
      environment: target?.environment,
      policyCommit: (await deps.policyCommit?.(policy)) ?? null,
    });
    const decision = await gate.authorizePass(terms, signal);
    if (!decision.approved) return refusal(`Operator approval required: ${decision.message}`);
    await passes.start(terms);
    const pass = passes.current();
    return pass ? reply(describePass(pass)) : refusal("The job pass ended already.");
  } catch (err) {
    if (err instanceof PassRequestError) return refusal(err.message);
    return refusal("The job pass could not be created.");
  }
}

/** An agent can ask for a pass, see its own and give it up. Nothing here approves or changes one. */
export function registerPassTools(
  server: McpServer,
  gate: ApprovalGate,
  deps: AgentDeps,
  target?: AgentTarget,
): void {
  const { passes } = deps;
  if (!gate.enabled || !passes) return;

  server.registerTool(
    "request-pass",
    {
      description:
        "Ask the local operator once for a job that runs commands several times. While the pass is active, run-with-secrets runs its commands without asking again. " +
        "Each command must match an [[agent.commands]] entry in relic.toml exactly, and a pass can only be narrower than that entry. " +
        "Ask for the fewest commands, keys, minutes and runs that the job needs. A pass can't be changed or extended. Stop on refusal.",
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.strictObject({
        commands: z
          .array(
            z.strictObject({
              command: z
                .array(z.string())
                .min(1)
                .describe('Exact argument list, e.g. ["npm", "test"]'),
              keys: z
                .array(z.string())
                .min(1)
                .optional()
                .describe(
                  'Key names as in the policy entry, "KEY" or "folder/KEY" (default: all keys of the entry). Never send values.',
                ),
            }),
          )
          .min(1)
          .max(MAX_PASS_COMMANDS),
        minutes: z
          .number()
          .int()
          .min(1)
          .max(MAX_PASS_MINUTES)
          .describe("Time after which the pass ends and stops its commands"),
        runs: z
          .number()
          .int()
          .min(1)
          .max(MAX_PASS_RUNS)
          .describe("Number of runs, for all commands together"),
        endsOnSleep: z
          .boolean()
          .optional()
          .describe("End the pass when the computer sleeps (default: true)"),
      }),
    },
    async (args, extra) => requestPass(args, gate, deps, extra.signal, target),
  );

  server.registerTool(
    "get-pass",
    {
      description: "Show the job pass of this server: its commands, its end and the runs left.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: z.strictObject({}),
    },
    async () => {
      const pass = passes.current();
      if (pass) return reply(describePass(pass));
      const last = passes.lastEnd();
      return reply({ active: false, ...(last && { endedBy: last.endedBy }) });
    },
  );

  server.registerTool(
    "end-pass",
    {
      description:
        "End the job pass as soon as the job is done. Commands of the pass that still run are stopped.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: z.strictObject({}),
    },
    async () => {
      const ended = passes.current() !== null;
      await passes.close("agent", CLOSE_WAIT_MS);
      return reply({ ended });
    },
  );
}
