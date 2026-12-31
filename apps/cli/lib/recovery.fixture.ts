/** For tests: an account in memory and a person at a terminal who answers from a list. */
import {
  type AccountCopy,
  openWithThisDevice,
  type Presence,
  type RecoveryAccount,
} from "@repo/auth";
import type { ConsentAction } from "./desktop-consent";
import type { RecoveryDeps } from "./recovery";

export const TICKET = "fedcba9876543210".repeat(4);

export class ExitError extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

export interface World {
  account: RecoveryAccount;
  copies: AccountCopy[];
  /** The master password that this device has saved. */
  password: string | null;
  /** What the system says when it asks for the login password. */
  presence: { answer: Presence; asked: number };
  events: string[];
  prompts: string[];
  asked: Array<{ action: ConsentAction; ticket: string }>;
}

/** An answer is a value, null to cancel, or a function that gets the prompt. */
export type Answer = string | boolean | null | ((prompt: string) => string | boolean | null);

export interface FixtureOptions {
  answers?: Answer[];
  interactive?: boolean;
  stdin?: string;
  env?: Record<string, string | undefined>;
}

export function makeRecoveryDeps(
  account: RecoveryAccount,
  { answers = [], interactive = true, stdin, env = {} }: FixtureOptions = {},
) {
  const world: World = {
    account,
    copies: [],
    password: null,
    presence: { answer: "confirmed", asked: 0 },
    events: [],
    prompts: [],
    asked: [],
  };
  const queue = [...answers];
  const answer = (prompt: string) => {
    world.prompts.push(prompt);
    const next = queue.shift();
    if (next === undefined) throw new Error(`Unexpected prompt: ${prompt}`);
    return typeof next === "function" ? next(prompt) : next;
  };
  let made = 0;
  const deps: RecoveryDeps = {
    hasSession: async () => true,
    backend: {
      getAccount: async () => world.account,
      listCopies: async () => world.copies,
      async saveRecoveryCode(copy) {
        world.events.push("save");
        const kept = world.copies.filter((other) => other.kind !== "recovery_code");
        const replaced = kept.length < world.copies.length;
        made++;
        world.copies = [
          ...kept,
          { ...copy, id: `copy_${made}`, kind: "recovery_code", createdAt: 1_767_000_000_000 },
        ];
        return { replaced };
      },
      async removeCopy(id) {
        world.events.push("remove");
        world.copies = world.copies.filter((copy) => copy.id !== id);
      },
      async updatePassword(args) {
        world.events.push(`update ${args.resetWith}`);
        world.account = {
          ...world.account,
          encryptedPrivateKey: args.newEncryptedPrivateKey,
          salt: args.newSalt,
        };
      },
    },
    openWithDevice: (withKeys) =>
      openWithThisDevice(withKeys, {
        getStoredPrivateKey: async () => null,
        getStoredPassword: async () => world.password,
      }),
    unlock: async () => null,
    confirmPresence: () => {
      world.presence.asked++;
      return world.presence.answer;
    },
    terminal: {
      interactive,
      stdinIsTTY: interactive,
      stdoutIsPipe: !interactive,
      readStdin: async () => {
        if (stdin === undefined) throw new Error("stdin was read");
        return stdin;
      },
      confirm: async (message) => answer(message) as boolean | null,
      // As the prompt does it: a wrong answer is asked again.
      async text(message, problem) {
        for (;;) {
          const value = answer(message) as string | null;
          if (value === null) return null;
          const wrong = problem(value);
          if (!wrong) return value;
          world.prompts.push(wrong);
        }
      },
      secret: async (message) => answer(message) as string | null,
    },
    readTicket: async () => TICKET,
    requestConsent: async (action, ticket) => {
      world.events.push("consent");
      world.asked.push({ action, ticket });
    },
    env,
    exit: async (code) => {
      throw new ExitError(code);
    },
  };
  return { deps, world };
}
