import { describe, expect, test } from "bun:test";
import {
  executeRotation,
  resolvePushTargets,
  type RotationContext,
  type StoreSecretInput,
} from "./execute";
import { capturePrinter } from "../ui.capture";
import {
  type CreatedCredential,
  type RotateOptions,
  type RotationAdapter,
  RotationError,
  type RotationDeps,
} from "./types";

const BASE_OPTIONS: RotateOptions = {
  provider: "stripe",
  environment: "production",
  key: "STRIPE_KEY",
};

function makeAdapter(
  events: string[],
  overrides: Partial<RotationAdapter> & {
    created?: CreatedCredential;
    revokeError?: Error;
    discardError?: Error;
  } = {},
) {
  const created = overrides.created ?? {
    value: "new-secret-value",
    oldCredentialLabel: "Stripe restricted key mk_old (…9876)",
    newCredentialLabel: "Stripe restricted key mk_new (…1234)",
    oldCredentialId: "mk_old",
    newCredentialId: "mk_new",
  };
  const calls = {
    create: [] as string[],
    revoke: [] as CreatedCredential[],
    discard: [] as CreatedCredential[],
  };
  const adapter: RotationAdapter = {
    id: "stripe",
    label: "Stripe",
    create: async (oldValue) => {
      calls.create.push(oldValue);
      events.push("create");
      return created;
    },
    revoke: async (_oldValue, credential) => {
      calls.revoke.push(credential);
      events.push("revoke");
      if (overrides.revokeError) throw overrides.revokeError;
    },
    discard: async (credential) => {
      calls.discard.push(credential);
      events.push("discard");
      if (overrides.discardError) throw overrides.discardError;
    },
  };
  return { adapter, calls, created };
}

function makeContext(
  events: string[],
  adapter: RotationAdapter,
  overrides: Partial<RotationContext> = {},
) {
  const stored: StoreSecretInput[] = [];
  const pushed: string[] = [];
  const { lines: out, to: toOut } = capturePrinter();
  const { lines: err, to: toErr } = capturePrinter();
  let confirmMessage = "";
  const ctx: RotationContext = {
    deps: {} as RotationDeps,
    target: {
      projectId: "proj_1",
      environmentId: "env_1",
      environmentName: "production",
      secret: {
        id: "secret_1",
        key: "STRIPE_KEY",
        encryptedValue: "enc_old_ciphertext",
        valueType: "string",
        scope: "shared",
      },
    },
    configuredPushTargets: [],
    decrypt: async () => "old-secret-value",
    encrypt: async (value) => `enc:${value}`,
    storeSecret: async (input) => {
      stored.push(input);
      events.push(`store:${input.encryptedValue}`);
    },
    confirm: async (message) => {
      confirmMessage = message;
      events.push("confirm");
      return true;
    },
    runPush: async (target) => {
      pushed.push(target);
      events.push(`push:${target}`);
      return 0;
    },
    createAdapter: async () => adapter,
    isInteractive: true,
    status: () => {},
    stopStatus: () => {},
    out: toOut,
    err: toErr,
    ...overrides,
  };
  return { ctx, stored, pushed, out, err, getConfirmMessage: () => confirmMessage };
}

describe("resolvePushTargets", () => {
  test("uses explicit targets, configured targets for --push, and dedupes", () => {
    expect(resolvePushTargets({}, ["vercel"])).toEqual([]);
    expect(resolvePushTargets({ push: true }, ["Vercel", "github"])).toEqual(["vercel", "github"]);
    expect(resolvePushTargets({ pushTarget: ["vercel,github", "vercel"] }, [])).toEqual([
      "vercel",
      "github",
    ]);
    expect(resolvePushTargets({ push: true, pushTarget: "github" }, ["vercel"])).toEqual([
      "github",
    ]);
  });

  test("rejects --push without configured targets and unknown targets", () => {
    expect(() => resolvePushTargets({ push: true }, [])).toThrow("No push targets configured");
    expect(() => resolvePushTargets({ pushTarget: "nope" }, [])).toThrow(
      "Unknown push target: nope",
    );
  });
});

describe("executeRotation", () => {
  test("creates, stores encrypted, pushes, confirms, then revokes", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx, stored, pushed, out, getConfirmMessage } = makeContext(events, adapter, {
      configuredPushTargets: ["vercel"],
    });

    const result = await executeRotation({ ...BASE_OPTIONS, push: true }, ctx);

    expect(result).toEqual({
      exitCode: 0,
      provider: "stripe",
      stored: true,
      pushed: ["vercel"],
      revoked: true,
    });
    expect(calls.create).toEqual(["old-secret-value"]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      environmentId: "env_1",
      secretId: "secret_1",
      key: "STRIPE_KEY",
      encryptedValue: "enc:new-secret-value",
      valueType: "string",
      scope: "shared",
    });
    expect(pushed).toEqual(["vercel"]);
    expect(calls.revoke).toHaveLength(1);
    expect(events).toEqual([
      "create",
      "store:enc:new-secret-value",
      "push:vercel",
      "confirm",
      "revoke",
    ]);
    expect(getConfirmMessage()).toContain("Stripe restricted key mk_old (…9876)");
    expect(getConfirmMessage()).toContain("saved and pushed");
    const output = out.join("\n");
    expect(output).toContain('as a new version of "production/STRIPE_KEY"');
    expect(output).not.toContain("old-secret-value");
    expect(output).not.toContain("new-secret-value");
  });

  test("--yes confirms revoking without prompting", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx } = makeContext(events, adapter);

    const result = await executeRotation({ ...BASE_OPTIONS, yes: true }, ctx);
    expect(result.revoked).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(events).toEqual(["create", "store:enc:new-secret-value", "revoke"]);
    expect(calls.revoke).toHaveLength(1);
  });

  test("leaves the old credential active when confirmation is declined", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx, out, stored } = makeContext(events, adapter, {
      confirm: async () => {
        events.push("confirm");
        return false;
      },
    });

    const result = await executeRotation(BASE_OPTIONS, ctx);
    expect(result).toEqual({
      exitCode: 0,
      provider: "stripe",
      stored: true,
      pushed: [],
      revoked: false,
    });
    expect(calls.revoke).toHaveLength(0);
    expect(stored).toHaveLength(1);
    expect(out.join("\n")).toContain("was not revoked");
  });

  test("restores the previous secret when a pending credential is not revoked", async () => {
    const events: string[] = [];
    const { adapter } = makeAdapter(events, {
      created: {
        value: "new-pending-password",
        oldCredentialLabel: 'PostgreSQL role "app" password',
        newCredentialLabel: 'PostgreSQL role "app" password',
        pendingUntilRevoke: true,
      },
    });
    const { ctx, stored, out } = makeContext(events, adapter, {
      confirm: async () => false,
    });

    const result = await executeRotation({ ...BASE_OPTIONS, provider: "postgres" }, ctx);
    expect(result.exitCode).toBe(0);
    expect(result.stored).toBe(false);
    expect(result.revoked).toBe(false);
    expect(stored).toHaveLength(2);
    expect(stored[1]!.encryptedValue).toBe("enc_old_ciphertext");
    expect(out.join("\n")).toContain("Restored the previous secret value");
  });

  test("does not revoke the old credential when a push fails", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx, err } = makeContext(events, adapter, {
      runPush: async (target) => {
        events.push(`push:${target}`);
        return 1;
      },
    });

    const result = await executeRotation({ ...BASE_OPTIONS, pushTarget: "vercel" }, ctx);
    expect(result.exitCode).toBe(1);
    expect(result.stored).toBe(true);
    expect(result.revoked).toBe(false);
    expect(calls.revoke).toHaveLength(0);
    expect(events).not.toContain("confirm");
    expect(err.join("\n")).toContain("Push to vercel failed");
    expect(err.join("\n")).toContain("old credential was not revoked");
  });

  test("discards a new credential when it cannot be saved", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx, err } = makeContext(events, adapter, {
      storeSecret: async () => {
        throw new Error("backend unavailable");
      },
    });

    const result = await executeRotation(BASE_OPTIONS, ctx);
    expect(result.exitCode).toBe(1);
    expect(result.stored).toBe(false);
    expect(calls.discard).toHaveLength(1);
    expect(calls.revoke).toHaveLength(0);
    expect(err.join("\n")).toContain("backend unavailable");
    expect(err.join("\n")).toContain("removed at the provider");
  });

  test("does not discard the new credential if cleanup fails", async () => {
    const events: string[] = [];
    const { adapter } = makeAdapter(events, { discardError: new Error("cleanup failed") });
    const { ctx } = makeContext(events, adapter, {
      storeSecret: async () => {
        throw new Error("backend unavailable");
      },
    });

    const result = await executeRotation(BASE_OPTIONS, ctx);
    expect(result.exitCode).toBe(1);
    expect(result.stored).toBe(false);
  });

  test("reports a failed revoke without losing the saved credential", async () => {
    const events: string[] = [];
    const { adapter } = makeAdapter(events, { revokeError: new Error("permission denied") });
    const { ctx, err } = makeContext(events, adapter);

    const result = await executeRotation({ ...BASE_OPTIONS, yes: true }, ctx);
    expect(result.exitCode).toBe(1);
    expect(result.stored).toBe(true);
    expect(result.revoked).toBe(false);
    expect(err.join("\n")).toContain("Failed to revoke");
    expect(err.join("\n")).toContain("Revoke the old credential manually");
  });

  test("refuses non-interactive runs without --yes before calling the provider", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events);
    const { ctx, err } = makeContext(events, adapter, { isInteractive: false });

    const result = await executeRotation(BASE_OPTIONS, ctx);
    expect(result.exitCode).toBe(2);
    expect(calls.create).toHaveLength(0);
    expect(err.join("\n")).toContain("Refusing to rotate without confirmation");
  });

  test("rejects unknown providers and non-string secrets before doing work", async () => {
    const events: string[] = [];
    const { adapter } = makeAdapter(events);
    const { ctx } = makeContext(events, adapter);

    const unknown = await executeRotation({ ...BASE_OPTIONS, provider: "nope" }, ctx);
    expect(unknown.exitCode).toBe(2);

    const nonString = await executeRotation(BASE_OPTIONS, {
      ...ctx,
      target: {
        ...ctx.target,
        secret: { ...ctx.target.secret, valueType: "number" },
      },
    });
    expect(nonString.exitCode).toBe(2);
  });

  test("does not store or revoke when the provider fails to create a credential", async () => {
    const events: string[] = [];
    const { adapter, calls } = makeAdapter(events, {});
    adapter.create = async () => {
      events.push("create-failed");
      throw new RotationError("Stripe said no", { code: "AUTH", hint: "Check the admin key." });
    };
    const { ctx, stored, err } = makeContext(events, adapter);

    const result = await executeRotation(BASE_OPTIONS, ctx);
    expect(result.exitCode).toBe(1);
    expect(result.stored).toBe(false);
    expect(stored).toHaveLength(0);
    expect(calls.revoke).toHaveLength(0);
    expect(err.join("\n")).toContain("Stripe said no");
    expect(err.join("\n")).toContain("Check the admin key.");
  });
});
