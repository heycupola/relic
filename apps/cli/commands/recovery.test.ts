import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  AuthNetworkError,
  openWithRecoveryCode,
  prepareRecoveryCode,
  recoveryCodeGroups,
} from "@repo/auth";
import {
  createUserKeys,
  decryptPrivateKeyWithPassword,
  type SerializedKeyPair,
} from "@repo/crypto";
import { fingerprintPublicKey } from "../lib/access-request";
import * as logger from "@repo/logger";
import { Command } from "commander";
import { ConvexError } from "convex/values";
import { type DesktopFlags, DesktopConsentError } from "../lib/desktop-consent";
import {
  type Answer,
  ExitError,
  type FixtureOptions,
  makeRecoveryDeps,
  TICKET,
} from "../lib/recovery.fixture";
import { capturePrinter, plain } from "../lib/ui.capture";
import {
  offerRecoveryCode,
  parsePasswordResetInput,
  type PasswordResetDeps,
  type PasswordResetOptions,
  passwordReset,
} from "./password";
import {
  parseRecoveryCheckInput,
  recoveryCheck,
  recoveryCreate,
  type RecoveryHandlers,
  recoveryRemove,
  recoveryStatus,
  registerRecoveryCommands,
  renderRecoveryStatus,
  runRecoveryAction,
} from "./recovery";
import type { RecoveryDeps } from "../lib/recovery";

const PASSWORD = "Synthetic password 123!";
const NEW_PASSWORD = "Synthetic other 456!";
const REVIEW: DesktopFlags = { review: true, json: true };
const DESKTOP: DesktopFlags = { desktop: true, stdin: true, json: true };
const CODE = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){7}/;

let keys: SerializedKeyPair;
let rotated: SerializedKeyPair;
let privateKey: CryptoKey;
let stdout = "";
let stderr = "";
let tracked: string[] = [];
const spies: Array<{ mockRestore: () => void }> = [];

beforeAll(async () => {
  [keys, rotated] = await Promise.all([createUserKeys(PASSWORD), createUserKeys(PASSWORD)]);
  privateKey = await decryptPrivateKeyWithPassword(keys.encryptedPrivateKey, PASSWORD, keys.salt);
});

beforeEach(() => {
  stdout = "";
  stderr = "";
  tracked = [];
  spies.push(
    spyOn(console, "log").mockImplementation((line: unknown) => {
      stdout += `${plain(String(line))}\n`;
    }),
    spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      stderr += plain(String(chunk));
      return true;
    }),
    spyOn(logger, "trackEvent").mockImplementation((event, properties) => {
      tracked.push(JSON.stringify([event, properties]));
    }),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

function setup(options: FixtureOptions = {}) {
  const made = makeRecoveryDeps({ id: "user_1", email: "ada@example.com", ...keys }, options);
  made.world.password = PASSWORD;
  return made;
}

type Made = ReturnType<typeof setup>;

/** Gives the account a code, as an earlier run would have. */
async function addCode({ deps, world }: Made): Promise<string> {
  const { code, copy } = await prepareRecoveryCode(privateKey, keys.publicKey);
  await deps.backend.saveRecoveryCode(copy);
  world.events = [];
  return code;
}

/** Runs a command to its end. The number is its exit code. */
async function run(
  command: (deps: RecoveryDeps) => Promise<void>,
  { deps }: Pick<Made, "deps">,
  json = false,
): Promise<number> {
  try {
    await runRecoveryAction("test", json, command, deps);
    return 0;
  } catch (err) {
    if (err instanceof ExitError) return err.code;
    throw err;
  }
}

const failure = () => (JSON.parse(stdout) as { error: { code: string; message: string } }).error;

/** Types the group that the prompt asks for, as it stands on the screen. */
const fromScreen: Answer = (prompt) => {
  const code = CODE.exec(stdout)![0];
  return recoveryCodeGroups(code)[Number(/\d/.exec(prompt)![0]) - 1]!.toLowerCase();
};

describe("relic recovery create", () => {
  const create = (made: Made, options: DesktopFlags = {}) =>
    run((deps) => recoveryCreate(options, deps), made, !!options.json);

  test("shows a code once and activates it after two of its groups are typed back", async () => {
    const made = setup({ answers: [fromScreen, "nope", fromScreen] });
    const { backend } = made.deps;
    const save = backend.saveRecoveryCode;
    backend.saveRecoveryCode = (copy) => {
      expect(made.world.prompts).toHaveLength(4);
      return save(copy);
    };
    expect(await create(made)).toBe(0);
    const code = CODE.exec(stdout)![0];
    expect(stdout.split(code)).toHaveLength(2);
    expect(stdout).toContain("password manager or on paper");
    expect(stdout).toMatch(/1 {4}2 {4}3 {4}4 {4}5 {4}6 {4}7 {4}8\n/);
    expect(stdout).toContain("The recovery code works");
    expect(made.world.prompts[2]).toMatch(/^That isn't group \d\. Look at the code again\.$/);
    await openWithRecoveryCode(backend, code);

    expect(stderr + tracked.join()).not.toContain(code);
    expect(JSON.stringify(made.world.copies)).not.toContain(code);
    expect(tracked).toHaveLength(1);
  });

  test("warns before it replaces a code, and a no keeps the old one", async () => {
    for (const answer of [false, null]) {
      const made = setup({ answers: [answer] });
      const older = await addCode(made);
      expect(await create(made)).toBe(1);
      expect(made.world.prompts[0]).toStartWith("Replace your recovery code of ");
      expect(stdout).toBe("");
      expect(stderr).toContain("Your recovery code still works");
      await openWithRecoveryCode(made.deps.backend, older);
    }
  });

  test("an abandoned confirmation keeps the old code and says that the new one is dead", async () => {
    for (const answers of [
      [true, null],
      [true, fromScreen, null],
    ] satisfies Answer[][]) {
      stdout = "";
      const made = setup({ answers });
      const older = await addCode(made);
      expect(await create(made)).toBe(1);
      expect(made.world.events).toEqual([]);
      expect(stderr).toContain("The code above doesn't work");
      expect(stderr).toContain("Your earlier code still works");
      await openWithRecoveryCode(made.deps.backend, older);
      await expect(
        openWithRecoveryCode(made.deps.backend, CODE.exec(stdout)![0]),
      ).rejects.toMatchObject({ code: "recovery_code_wrong" });
    }
  });

  test("replaces the old code after a yes", async () => {
    const made = setup({ answers: [true, fromScreen, fromScreen] });
    const older = await addCode(made);
    expect(await create(made)).toBe(0);
    expect(stdout).toContain("The earlier one doesn't anymore");
    await expect(openWithRecoveryCode(made.deps.backend, older)).rejects.toMatchObject({
      code: "recovery_code_wrong",
    });
  });

  test("says which code works when saving fails", async () => {
    const offline = async (): Promise<never> => {
      throw new AuthNetworkError();
    };
    const refused = setup({ answers: [fromScreen, fromScreen] });
    refused.deps.backend.saveRecoveryCode = async () => {
      throw new ConvexError({ code: "INVALID_OPERATION", message: "The keys changed." });
    };
    expect(await create(refused)).toBe(1);
    expect(stderr).toContain("The code above doesn't work, and nothing else changed");
    expect(stderr).toContain("The keys changed.");

    stdout = "";
    stderr = "";
    const unknown = setup({ answers: [fromScreen, fromScreen] });
    let lists = 0;
    unknown.deps.backend.saveRecoveryCode = offline;
    unknown.deps.backend.listCopies = async () => (lists++ < 2 ? [] : offline());
    expect(await create(unknown)).toBe(1);
    expect(stderr).toContain("may or may not work");
    expect(stderr).toContain("relic recovery check");
  });

  test("shows no code when the login password is not confirmed", async () => {
    const made = setup();
    made.world.presence.answer = "refused";
    expect(await create(made)).toBe(1);
    expect(made.world.presence.asked).toBe(1);
    expect(stderr).toContain("The login password wasn't confirmed");
    expect(CODE.test(stdout)).toBe(false);
    expect(made.world.events).toEqual([]);
  });

  test("goes on where the system has no login password, or the master password was typed", async () => {
    const without = setup({ answers: [fromScreen, fromScreen] });
    without.world.presence.answer = "unavailable";
    expect(await create(without)).toBe(0);

    stdout = "";
    const typed = setup({ answers: [fromScreen, fromScreen] });
    const { openWithDevice } = typed.deps;
    typed.deps.unlock = openWithDevice;
    typed.deps.openWithDevice = async () => null;
    expect(await create(typed)).toBe(0);
    expect(typed.world.presence.asked).toBe(0);
  });

  test("is refused without a person, before Relic is asked", async () => {
    const cases: Array<[FixtureOptions, DesktopFlags, string]> = [
      [{ interactive: false }, {}, "needs a person at an interactive terminal"],
      [{ env: { CI: "true" } }, {}, "needs a person at an interactive terminal"],
      [{ env: { RELIC_API_KEY: "x" } }, {}, "Unset RELIC_SERVICE_TOKEN and RELIC_API_KEY"],
    ];
    for (const [options, flags, message] of cases) {
      stderr = "";
      const made = setup(options);
      made.deps.backend.getAccount = async () => {
        throw new Error("Relic was asked");
      };
      expect(await create(made, flags)).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain(message);
    }
    for (const [options, flags, code] of [
      [{}, { json: true }, "approval_required"],
      [{ interactive: false }, { json: true }, "approval_required"],
      [{ interactive: false }, { json: true, desktop: true }, "approval_required"],
      [{ interactive: false, env: { CI: "1" } }, DESKTOP, "invalid_option"],
      [{ interactive: false, env: { RELIC_SERVICE_TOKEN: "x" } }, DESKTOP, "invalid_option"],
      [{ interactive: false }, { json: true, stdin: true }, "invalid_option"],
    ] satisfies Array<[FixtureOptions, DesktopFlags, string]>) {
      stdout = "";
      const made = setup(options);
      expect(await create(made, flags)).toBe(1);
      expect(failure().code).toBe(code);
      expect(made.world.events).toEqual([]);
    }
  });

  test("the app reviews and confirms the same action, and then gets the code", async () => {
    const made = setup({ interactive: false });
    const older = await addCode(made);
    expect(await create(made, REVIEW)).toBe(0);
    const { action } = JSON.parse(stdout);
    expect(action).toEqual({
      kind: "recovery.create",
      accountId: "user_1",
      email: "ada@example.com",
      keyFingerprint: await fingerprintPublicKey(keys.publicKey),
      replacesCreatedAt: 1_767_000_000_000,
    });
    expect(made.world.events).toEqual([]);

    stdout = "";
    expect(await create(made, DESKTOP)).toBe(0);
    expect(made.world.asked).toEqual([{ action, ticket: TICKET }]);
    expect(made.world.events).toEqual(["consent", "save"]);
    const result = JSON.parse(stdout);
    expect(result).toEqual({
      status: "created",
      code: expect.stringMatching(CODE),
      replaced: true,
    });
    await openWithRecoveryCode(made.deps.backend, result.code);
    expect(result.code).not.toBe(older);
    expect(stderr).toBe("");
  });

  test("a refusal by the app makes no code", async () => {
    const made = setup({ interactive: false });
    made.deps.requestConsent = async () => {
      throw new DesktopConsentError("Changed.", "review_changed");
    };
    expect(await create(made, DESKTOP)).toBe(1);
    expect(failure()).toEqual({ code: "review_changed", message: "Changed." });
    expect(made.world.events).toEqual([]);

    stdout = "";
    const toFile = setup({ interactive: false });
    Object.defineProperty(toFile.deps.terminal, "stdoutIsPipe", { value: false });
    expect(await create(toFile, DESKTOP)).toBe(1);
    expect(toFile.world.events).toEqual([]);
  });

  test("needs the keys on this device", async () => {
    const locked = setup({ interactive: false });
    locked.world.password = null;
    expect(await create(locked, REVIEW)).toBe(1);
    expect(failure().code).toBe("password_required");

    stdout = "";
    const empty = setup({ interactive: false });
    empty.world.account = { id: "user_1" };
    expect(await create(empty, REVIEW)).toBe(1);
    expect(failure().code).toBe("no_keys");

    const wrong = setup();
    wrong.world.password = null;
    wrong.deps.unlock = (account) =>
      decryptPrivateKeyWithPassword(account.encryptedPrivateKey, "wrong", account.salt);
    expect(await create(wrong)).toBe(1);
    expect(stderr).toContain("relic password reset");
  });
});

describe("relic recovery check", () => {
  const check = (made: Made, options: { stdin?: boolean; json?: boolean } = {}) =>
    run((deps) => recoveryCheck(options, deps), made, !!options.json);

  test("accepts the code from stdin and leaves it as it is", async () => {
    const made = setup({ interactive: false });
    const code = await addCode(made);
    for (const input of [JSON.stringify({ recoveryCode: code }), `${code.toLowerCase()}\n`]) {
      stdout = "";
      made.deps.terminal.readStdin = async () => input;
      expect(await check(made, { stdin: true, json: true })).toBe(0);
      expect(JSON.parse(stdout)).toEqual({ status: "valid" });
    }
    expect(made.world.events).toEqual([]);
  });

  test("tells a mistyped, a wrong and a missing code apart, and repeats none", async () => {
    const { code: other } = await prepareRecoveryCode(privateKey, keys.publicKey);
    const typo = `${other.slice(0, -1)}${other.endsWith("Z") ? "Y" : "Z"}`;
    for (const [input, hasCode, expected] of [
      [typo, true, "recovery_code_invalid"],
      [other, true, "recovery_code_wrong"],
      [other, false, "no_recovery_code"],
    ] as const) {
      stdout = "";
      const made = setup({ interactive: false, stdin: input });
      if (hasCode) await addCode(made);
      expect(await check(made, { stdin: true, json: true })).toBe(1);
      expect(failure().code).toBe(expected);
      expect(stdout).not.toContain(input.slice(0, 9));
    }
  });

  test("has no code after the keys were rotated", async () => {
    const made = setup({ interactive: false });
    const code = await addCode(made);
    made.world.account = { ...made.world.account, ...rotated };
    made.deps.terminal.readStdin = async () => code;
    expect(await check(made, { stdin: true, json: true })).toBe(1);
    expect(failure().code).toBe("no_recovery_code");
  });

  test("asks again after a typing mistake at the prompt, but not forever", async () => {
    let code = "";
    const made = setup({ answers: ["typo", () => code] });
    code = await addCode(made);
    expect(await check(made)).toBe(0);
    expect(stderr).toContain("Check it for a typing mistake");
    expect(stdout).toContain("This recovery code works");

    const stubborn = setup({ answers: ["a", "b", "c"] });
    await addCode(stubborn);
    expect(await check(stubborn)).toBe(1);

    const none = setup();
    expect(await check(none)).toBe(1);
    expect(none.world.prompts).toEqual([]);
    expect(stderr).toContain("relic recovery create");
  });

  test("refuses bad input without repeating it", () => {
    for (const text of ["", "\n", '{"recoveryCode":""}', '{"code":"hunter2"}', '{"hunter2']) {
      let error: unknown;
      try {
        parseRecoveryCheckInput(text);
      } catch (err) {
        error = err;
      }
      expect(error).toMatchObject({ code: "invalid_option" });
      expect(String(error)).not.toContain("hunter2");
    }
  });
});

describe("relic recovery remove", () => {
  const remove = (made: Made, options: DesktopFlags = {}) =>
    run((deps) => recoveryRemove(options, deps), made, !!options.json);

  test("says what is left, and removes only after a yes", async () => {
    const no = setup({ answers: [false] });
    await addCode(no);
    expect(await remove(no)).toBe(1);
    expect(no.world.events).toEqual([]);
    expect(stdout).toContain("only your master password can open your secrets");

    const yes = setup({ answers: [true] });
    await addCode(yes);
    expect(await remove(yes)).toBe(0);
    expect(yes.world.copies).toEqual([]);
    expect(stdout).toContain("Recovery code removed");
  });

  test("needs a person, and the app confirms exactly this code", async () => {
    const piped = setup({ interactive: false });
    await addCode(piped);
    expect(await remove(piped)).toBe(1);
    expect(await remove(piped, { json: true })).toBe(1);
    expect(failure().code).toBe("approval_required");
    expect(piped.world.events).toEqual([]);

    stdout = "";
    expect(await remove(piped, REVIEW)).toBe(0);
    const { action } = JSON.parse(stdout);
    expect(action).toEqual({
      kind: "recovery.remove",
      accountId: "user_1",
      email: "ada@example.com",
      createdAt: 1_767_000_000_000,
      passkeys: 0,
    });
    stdout = "";
    expect(await remove(piped, DESKTOP)).toBe(0);
    expect(piped.world.asked).toEqual([{ action, ticket: TICKET }]);
    expect(JSON.parse(stdout)).toEqual({ status: "removed" });
  });

  test("reports a code that is not there, or is gone by now", async () => {
    const none = setup({ interactive: false });
    expect(await remove(none, REVIEW)).toBe(1);
    expect(failure().code).toBe("no_recovery_code");

    stdout = "";
    const gone = setup({ interactive: false });
    await addCode(gone);
    gone.deps.backend.removeCopy = async () => {
      throw new ConvexError({ code: "INVALID_ARGUMENTS", message: "Already removed." });
    };
    expect(await remove(gone, DESKTOP)).toBe(1);
    expect(failure().code).toBe("no_recovery_code");
  });
});

describe("relic recovery status", () => {
  test("prints what can open the account", async () => {
    const made = setup({ interactive: false });
    const status = async () => {
      stdout = "";
      expect(await run((deps) => recoveryStatus({ json: true }, deps), made, true)).toBe(0);
      return JSON.parse(stdout);
    };
    expect(await status()).toEqual({
      hasKeys: true,
      recoveryCode: null,
      passkeys: 0,
      canUnlock: true,
    });
    await addCode(made);
    const copy = made.world.copies[0]!;
    made.world.copies.push({ ...copy, id: "passkey_1", kind: "passkey" });
    made.world.password = "Synthetic outdated 1!";
    expect(await status()).toEqual({
      hasKeys: true,
      recoveryCode: { createdAt: copy.createdAt },
      passkeys: 1,
      canUnlock: false,
    });
    made.world.account = { id: "user_1" };
    expect(await status()).toEqual({
      hasKeys: false,
      recoveryCode: null,
      passkeys: 0,
      canUnlock: false,
    });
  });

  test("names the one next step", () => {
    const render = (status: Parameters<typeof renderRecoveryStatus>[0]) => {
      const { lines, to } = capturePrinter();
      renderRecoveryStatus(status, to);
      return lines;
    };
    const base = { hasKeys: true, recoveryCode: null, passkeys: 0, canUnlock: true };
    expect(render(base)).toEqual([
      "Recovery code  none",
      "Passkeys       none",
      "This device    can open your secrets",
      "",
      "If you forget your master password, only a recovery code can help. Make one with relic recovery create.",
    ]);
    expect(render({ ...base, recoveryCode: { createdAt: 0 } })).toHaveLength(3);
    expect(render({ ...base, hasKeys: false })[0]).toContain("relic password set");
  });
});

describe("relic password reset", () => {
  function setupReset(options: FixtureOptions = {}, overrides: Partial<PasswordResetDeps> = {}) {
    const made = setup(options);
    const remembered: string[] = [];
    const deps: PasswordResetDeps = {
      ...made.deps,
      promptNewPassword: async () => {
        made.world.prompts.push("new password");
        return NEW_PASSWORD;
      },
      remember: async (_account, password) => {
        remembered.push(password);
        return "saved";
      },
      isPasswordFromEnv: () => false,
      ...overrides,
    };
    return { ...made, deps, remembered };
  }

  async function reset(options: PasswordResetOptions, deps: PasswordResetDeps): Promise<number> {
    try {
      await passwordReset(options, deps);
      return 0;
    } catch (err) {
      if (err instanceof ExitError) return err.code;
      throw err;
    }
  }

  test("keeps the password when the login password is not confirmed", async () => {
    const made = setup();
    made.world.presence.answer = "refused";
    const deps = {
      ...made.deps,
      promptNewPassword: async (): Promise<string> => {
        throw new Error("asked too early");
      },
      remember: async () => "saved" as const,
      isPasswordFromEnv: () => false,
    };
    expect(await reset({}, deps)).toBe(1);
    expect(made.world.presence.asked).toBe(1);
    expect(stderr).toContain("The login password wasn't confirmed");
    expect(made.world.events).toEqual([]);
  });

  async function expectNewPassword({ world }: Pick<Made, "world">) {
    const { encryptedPrivateKey, salt } = world.account;
    await decryptPrivateKeyWithPassword(encryptedPrivateKey!, NEW_PASSWORD, salt!);
  }

  test("uses the key on this device and names the other devices", async () => {
    const made = setupReset({}, { isPasswordFromEnv: () => true });
    expect(await reset({}, made.deps)).toBe(0);
    await expectNewPassword(made);
    expect(made.world.events).toEqual(["update device"]);
    expect(made.remembered).toEqual([NEW_PASSWORD]);
    expect(stderr).toContain("New master password set and saved on this device");
    expect(stderr).toContain("Your other devices need it too");
    expect(stderr).toContain("RELIC_PASSWORD still holds the old master password");
    expect(stderr + stdout + tracked.join()).not.toContain(NEW_PASSWORD);
  });

  test("falls back to the recovery code when this device is locked", async () => {
    let code = "";
    const made = setupReset({ answers: [() => code] });
    code = await addCode(made);
    made.world.password = null;
    expect(await reset({}, made.deps)).toBe(0);
    expect(made.world.prompts).toEqual(["Recovery code", "new password"]);
    expect(made.world.events).toEqual(["update recovery_code"]);
    await expectNewPassword(made);
    await openWithRecoveryCode(made.deps.backend, code);
    expect(stderr).toContain("Your recovery code still works");
  });

  test("says how to go on when neither is there", async () => {
    const locked = setupReset();
    locked.world.password = null;
    expect(await reset({}, locked.deps)).toBe(1);
    expect(stderr).toContain("the account has no recovery code");
    expect(stderr).toContain("relic unlock");
    expect(locked.world.prompts).toEqual([]);

    expect(await reset({ recoveryCode: true }, setupReset().deps)).toBe(1);
    expect(stderr).toContain("This account has no recovery code");
  });

  test("an abandoned prompt changes nothing", async () => {
    const made = setupReset({ answers: [null] });
    await addCode(made);
    expect(await reset({ recoveryCode: true }, made.deps)).toBe(1);
    expect(stderr).toContain("Cancelled. Your password was not changed");
    expect(made.world.events).toEqual([]);
  });

  test("takes the recovery code from stdin without a person, also in CI", async () => {
    for (const options of [
      { stdin: true, json: true },
      { recoveryCode: true, json: true },
    ]) {
      stdout = "";
      const made = setupReset({ interactive: false, env: { CI: "1" } });
      const recoveryCode = await addCode(made);
      made.deps.terminal.readStdin = async () =>
        JSON.stringify({ newPassword: NEW_PASSWORD, recoveryCode });
      expect(await reset(options, made.deps)).toBe(0);
      expect(JSON.parse(stdout)).toEqual({ status: "reset" });
      expect(stderr).toBe("");
      await expectNewPassword(made);
    }
  });

  test("is refused without a person and without a code", async () => {
    const stdin = JSON.stringify({ newPassword: NEW_PASSWORD });
    for (const [options, code] of [
      [{ json: true }, "approval_required"],
      [{ stdin: true, json: true }, "approval_required"],
      [{ recoveryCode: true, stdin: true, json: true }, "invalid_option"],
      [{ desktop: true, json: true }, "approval_required"],
      [{ ...DESKTOP, recoveryCode: true }, "invalid_option"],
    ] satisfies Array<[PasswordResetOptions, string]>) {
      stdout = "";
      const made = setupReset({ interactive: false, stdin });
      expect(await reset(options, made.deps)).toBe(1);
      expect(failure().code).toBe(code);
      expect(made.world.events).toEqual([]);
    }
    // No look at stdin: a script that left it open would hang.
    const silent = setupReset({ interactive: false });
    expect(await reset({}, silent.deps)).toBe(1);
    expect(stderr).toContain("needs a person at an interactive terminal");

    stderr = "";
    const ci = setupReset({ env: { CI: "1" } });
    expect(await reset({}, ci.deps)).toBe(1);
    expect(stderr).toContain("needs a person at an interactive terminal");
    expect(ci.world.events).toEqual([]);
  });

  test("the app confirms the account, and the password stays out of the action", async () => {
    const made = setupReset({
      interactive: false,
      stdin: JSON.stringify({ ticket: TICKET, newPassword: NEW_PASSWORD }),
    });
    expect(await reset(REVIEW, made.deps)).toBe(0);
    const { action } = JSON.parse(stdout);
    expect(action).toEqual({
      kind: "password.reset",
      accountId: "user_1",
      email: "ada@example.com",
      keyFingerprint: await fingerprintPublicKey(keys.publicKey),
    });
    stdout = "";
    expect(await reset(DESKTOP, made.deps)).toBe(0);
    expect(made.world.asked).toEqual([{ action, ticket: TICKET }]);
    expect(made.world.events).toEqual(["consent", "update device"]);
    expect(JSON.parse(stdout)).toEqual({ status: "reset" });
    await expectNewPassword(made);
  });

  test("refuses a wrong or mistyped code and a weak password", async () => {
    const { code: other } = await prepareRecoveryCode(privateKey, keys.publicKey);
    for (const [newPassword, recoveryCode, expected] of [
      [NEW_PASSWORD, other, "recovery_code_wrong"],
      [NEW_PASSWORD, "typo", "recovery_code_invalid"],
      ["short", other, "invalid_option"],
    ]) {
      stdout = "";
      const made = setupReset({
        interactive: false,
        stdin: JSON.stringify({ newPassword, recoveryCode }),
      });
      await addCode(made);
      expect(await reset({ stdin: true, json: true }, made.deps)).toBe(1);
      expect(failure().code).toBe(expected!);
      expect(made.world.events).toEqual([]);
    }
  });

  test("a refused keychain is reported, although the password is new", async () => {
    const made = setupReset({}, { remember: async () => "refused" });
    expect(await reset({}, made.deps)).toBe(1);
    await expectNewPassword(made);
    expect(stderr).toContain("New master password set, but it couldn't be saved on this device");

    stderr = "";
    const none = setupReset({}, { remember: async () => "no_keychain" });
    expect(await reset({}, none.deps)).toBe(0);
    expect(stderr).not.toContain("saved on this device");
  });

  test("never repeats input it can't read", () => {
    for (const [text, desktop] of [
      ["hunter2", false],
      ['{"newPassword":"hunter2"', false],
      ['{"newPassword":""}', false],
      ['{"newPassword":"hunter2","extra":1}', false],
      [`{"newPassword":"hunter2","ticket":"${TICKET}"}`, false],
      ['{"newPassword":"hunter2"}', true],
      [`{"newPassword":"hunter2","ticket":"${TICKET}","recoveryCode":"x"}`, true],
    ] as const) {
      let error: unknown;
      try {
        parsePasswordResetInput(text, desktop);
      } catch (err) {
        error = err;
      }
      expect(error).toMatchObject({ code: "invalid_option" });
      expect(String(error)).not.toContain("hunter2");
    }
  });
});

describe("the recovery code at the end of relic password set", () => {
  test("is offered, can be skipped, and never fails the setup", async () => {
    const accepted = setup({ answers: [true, fromScreen, fromScreen] });
    await offerRecoveryCode(keys, PASSWORD, accepted.deps);
    await openWithRecoveryCode(accepted.deps.backend, CODE.exec(stdout)![0]);

    for (const [answers, message] of [
      [[false], "Skipped."],
      [[null], "Skipped."],
      [[true, null], "The code above doesn't work"],
    ] satisfies Array<[Answer[], string]>) {
      stdout = "";
      stderr = "";
      const made = setup({ answers });
      await offerRecoveryCode(keys, PASSWORD, made.deps);
      expect(made.world.events).toEqual([]);
      expect(stderr).toContain(message);
      expect(stderr).toContain("relic recovery create");
    }

    stdout = "";
    const offline = setup({ answers: [true, fromScreen, fromScreen] });
    offline.deps.backend.saveRecoveryCode = async () => {
      throw new AuthNetworkError();
    };
    await offerRecoveryCode(keys, PASSWORD, offline.deps);
    expect(stderr).toContain("The code above doesn't work, and nothing else changed");
  });
});

describe("recovery command parsing", () => {
  test("registers the commands, and no option takes a code", async () => {
    const calls: unknown[] = [];
    const note = (name: string) => async (options: object) => {
      calls.push([name, { ...options }]);
    };
    const handlers = Object.fromEntries(
      ["status", "create", "check", "remove"].map((name) => [name, note(name)]),
    ) as unknown as RecoveryHandlers;
    const program = new Command().exitOverride().configureOutput({ writeErr: () => {} });
    registerRecoveryCommands(program, handlers);
    const recovery = program.commands[0]!;
    expect(recovery.commands.map((command) => command.name())).toEqual([
      "status",
      "create",
      "check",
      "remove",
    ]);
    for (const command of recovery.commands) {
      expect(command.options.every((option) => option.isBoolean())).toBe(true);
    }
    const parse = (...argv: string[]) =>
      program.parseAsync(["recovery", ...argv], { from: "user" });
    await parse("check", "--stdin", "--json");
    expect(calls).toEqual([["check", { stdin: true, json: true }]]);
    await expect(parse("check", "SOME-CODE")).rejects.toMatchObject({
      code: "commander.excessArguments",
    });
  });
});
