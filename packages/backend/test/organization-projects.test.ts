import type { GenericCtx } from "@convex-dev/better-auth";
import {
  buildRotationPayload,
  createProjectKey,
  createUserKeys,
  decryptPrivateKeyWithPassword,
  decryptSecret,
  encryptSecret,
  unwrapAESKeyWithRSA,
  wrapProjectKeyFor,
} from "@repo/crypto";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { convexTest, type TestConvex } from "convex-test";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { DataModel, Id } from "../convex/_generated/dataModel";
import { createAuthOptions } from "../convex/auth";
import authSchema from "../convex/betterAuth/schema";
import { betterAuthAdapter } from "../convex/lib/betterAuthStore";
import { ErrorCode } from "../convex/lib/errors";
import { UNKNOWN_MEMBER_MESSAGE } from "../convex/lib/helpers";
import { EmailKind } from "../convex/lib/types";
import schema from "../convex/schema";
import { betterAuthModules, expectConvexError, listEmails, mockBilling, modules } from "./setup";

type Keys = {
  publicKey: string;
  encryptedPrivateKey: string;
  salt: string;
  privateKey: CryptoKey;
};
type Account = {
  id: string;
  email: string;
  keys: Keys;
  asUser: ReturnType<TestConvex<typeof schema>["withIdentity"]>;
};

const PASSWORD = "organization-projects-test-password";
const SECRET_VALUE = "postgres://user:pass@db.internal/app";

let t: TestConvex<typeof schema>;
// Key generation is slow, and only the owner and the admin need keys of their own.
let ownerKeys: Keys;
let otherKeys: Keys;

async function makeKeys(): Promise<Keys> {
  const keys = await createUserKeys(PASSWORD);
  const privateKey = await decryptPrivateKeyWithPassword(
    keys.encryptedPrivateKey,
    PASSWORD,
    keys.salt,
  );
  return { ...keys, privateKey };
}

function createTestAuth(ctx: GenericCtx<DataModel>) {
  const options = createAuthOptions(ctx);
  return betterAuth({ ...options, plugins: [...options.plugins, testUtils()] });
}
type TestAuth = ReturnType<typeof createTestAuth>;

/** Runs a Better Auth endpoint signed in as this account. */
function asSignedIn<T>(account: Account, fn: (auth: TestAuth, headers: Headers) => Promise<T>) {
  return t.run(async (ctx) => {
    const auth = createTestAuth(ctx);
    const context = await auth.$context;
    const { headers } = await context.test.login({ userId: account.id });
    return await fn(auth, new Headers({ cookie: headers.get("cookie") ?? "" }));
  });
}

async function createAccount(
  email: string,
  keys: Keys = otherKeys,
  options: { hasPro?: boolean; withKeys?: boolean } = {},
): Promise<Account> {
  const now = Date.now();
  const name = email.split("@")[0]!;
  const doc = await t.run((ctx) =>
    ctx.runMutation(betterAuthAdapter.create, {
      input: {
        model: "user",
        data: {
          email,
          name,
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          hasPro: options.hasPro ?? false,
          ...(options.withKeys === false
            ? {}
            : {
                publicKey: keys.publicKey,
                encryptedPrivateKey: keys.encryptedPrivateKey,
                salt: keys.salt,
              }),
        },
      },
    }),
  );
  const id = String(doc._id);
  return { id, email, keys, asUser: t.withIdentity({ subject: id, email, name }) };
}

async function createOrganization(owner: Account, options: { withPlan?: boolean } = {}) {
  const organization = await asSignedIn(owner, (auth, headers) =>
    auth.api.createOrganization({ headers, body: { name: "Acme", slug: "acme" } }),
  );
  const organizationId = String(organization.id);
  if (options.withPlan !== false) {
    await t.mutation(internal.organizationProject._setOrganizationPlan, {
      organizationId,
      plan: "team",
    });
  }
  return organizationId;
}

async function join(organizationId: string, account: Account, role = "member") {
  await t.run(async (ctx) => {
    await createTestAuth(ctx).api.addMember({
      body: { organizationId, userId: account.id, role: role as "member" },
    });
  });
}

async function createProject(
  owner: Account,
  organizationId: string | undefined,
  organizationAccess?: "none" | "viewer" | "editor",
  name = "api",
) {
  const { encryptedProjectKey, projectKey } = await createProjectKey(owner.keys.publicKey);
  const result = await owner.asUser.action(api.project.createProject, {
    name,
    encryptedProjectKey,
    organizationId,
    organizationAccess,
  });
  if (result.status !== "success") throw new Error(result.message);
  return { projectId: result.projectId, projectKey };
}

async function addSecret(account: Account, projectId: Id<"project">, projectKey: CryptoKey) {
  const { id: environmentId } = await account.asUser.mutation(api.environment.createEnvironment, {
    projectId,
    name: "production",
  });
  const { id: secretId } = await account.asUser.mutation(api.secret.createSecret, {
    environmentId,
    key: "DATABASE_URL",
    encryptedValue: await encryptSecret(projectKey, SECRET_VALUE),
    valueType: "string",
  });
  return { environmentId, secretId };
}

/** What a manager's device does with the list of members waiting for a key. */
async function grantAll(manager: Account) {
  const { projects } = await manager.asUser.query(api.organizationProject.listPendingKeyGrants, {});
  for (const project of projects) {
    const key = await unwrapAESKeyWithRSA(project.encryptedProjectKey, manager.keys.privateKey);
    const ready = project.members.filter((member) => member.publicKey !== null);
    await manager.asUser.mutation(api.organizationProject.grantProjectKeys, {
      projectId: project.projectId,
      keyVersion: project.keyVersion,
      grants: await Promise.all(
        ready.map(async (member) => ({
          userId: member.userId,
          publicKey: member.publicKey!,
          encryptedProjectKey: await wrapProjectKeyFor(key, member.publicKey!),
        })),
      ),
    });
  }
  return projects;
}

async function share(
  manager: Account,
  target: Account,
  projectId: Id<"project">,
  projectKey: CryptoKey,
  role?: "viewer" | "editor",
) {
  const result = await manager.asUser.action(api.projectShare.shareProject, {
    projectId,
    userEmail: target.email,
    encryptedProjectKey: await wrapProjectKeyFor(projectKey, target.keys.publicKey),
    role,
  });
  if (!result.success) throw new Error(result.message);
  return result.shareId;
}

async function readValue(account: Account, projectId: Id<"project">) {
  const project = await account.asUser.query(api.project.getProject, { projectId });
  const key = await unwrapAESKeyWithRSA(project.encryptedProjectKey, account.keys.privateKey);
  const [secret] = await account.asUser.query(api.secret.getAllSecretsForProject, { projectId });
  return await decryptSecret(key, secret!.encryptedValue);
}

beforeAll(async () => {
  [ownerKeys, otherKeys] = await Promise.all([makeKeys(), makeKeys()]);
});

beforeEach(() => {
  mockBilling.reset();
  t = convexTest(schema, modules);
  t.registerComponent("betterAuth", authSchema, betterAuthModules);
});

describe("organization projects", () => {
  test("need the organization's plan and membership, and never touch personal limits", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const outsider = await createAccount("outsider@else.test");
    const organizationId = await createOrganization(owner, { withPlan: false });

    await expectConvexError(
      () => createProject(owner, organizationId),
      ErrorCode.TEAM_PLAN_REQUIRED,
    );
    await t.mutation(internal.organizationProject._setOrganizationPlan, {
      organizationId,
      plan: "team",
    });
    await expectConvexError(
      () => createProject(outsider, organizationId),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    // A Free account includes one project; three organization projects don't use it up.
    for (const name of ["api", "web", "jobs"]) {
      await createProject(owner, organizationId, "none", name);
    }
    await createProject(owner, undefined, undefined, "api");
    await expectConvexError(
      () => createProject(owner, organizationId, "none", "api"),
      ErrorCode.RESOURCE_ALREADY_EXISTS,
    );

    const overview = await owner.asUser.query(api.billing.getBillingOverview, {});
    expect(overview.projects.active).toBe(1);
    const { projects } = await owner.asUser.query(api.project.listUserProjects, {});
    expect(projects.filter((project) => project.organizationName === "Acme")).toHaveLength(3);
    expect(projects.every((project) => project.status === "owned")).toBe(true);
  });

  test("members get their key from a manager's device, then read with it", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const admin = await createAccount("admin@acme.test");
    const member = await createAccount("member@acme.test");
    const keyless = await createAccount("new@acme.test", otherKeys, { withKeys: false });
    const organizationId = await createOrganization(owner);
    await join(organizationId, admin, "admin");
    await join(organizationId, member);
    await join(organizationId, keyless);

    const open = await createProject(owner, organizationId, "viewer", "open");
    const closed = await createProject(owner, organizationId, "none", "closed");
    await addSecret(owner, open.projectId, open.projectKey);

    // Membership alone opens nothing: no one has wrapped the key yet.
    await expectConvexError(
      () => member.asUser.query(api.project.getProject, { projectId: open.projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    expect(
      (await member.asUser.query(api.organizationProject.listPendingKeyGrants, {})).projects,
    ).toEqual([]);

    const waiting = await grantAll(owner);
    const emails = (name: string) =>
      waiting.find((project) => project.projectName === name)?.members.map((m) => m.email);
    expect(emails("open")).toEqual(["admin@acme.test", "member@acme.test", "new@acme.test"]);
    expect(emails("closed")).toEqual(["admin@acme.test"]);

    expect(await readValue(member, open.projectId)).toBe(SECRET_VALUE);
    await expectConvexError(
      () => member.asUser.query(api.project.getProject, { projectId: closed.projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );

    // Only the person without keys is still waiting, and an admin can see that too.
    const after = await admin.asUser.query(api.organizationProject.listPendingKeyGrants, {});
    expect(after.projects.flatMap((project) => project.members)).toEqual([
      { userId: keyless.id, email: "new@acme.test", name: "new", publicKey: null },
    ]);
  });

  test("a grant is refused for people who shouldn't have the project or changed keys", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const member = await createAccount("member@acme.test");
    const outsider = await createAccount("outsider@else.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);
    const { projectId } = await createProject(owner, organizationId, "none");

    const grant = (target: Account, publicKey: string, keyVersion = 1) =>
      owner.asUser.mutation(api.organizationProject.grantProjectKeys, {
        projectId,
        keyVersion,
        grants: [{ userId: target.id, publicKey, encryptedProjectKey: "wrapped" }],
      });
    await expectConvexError(
      () => grant(outsider, otherKeys.publicKey),
      ErrorCode.INVALID_OPERATION,
    );
    await expectConvexError(() => grant(member, otherKeys.publicKey), ErrorCode.INVALID_OPERATION);

    await owner.asUser.mutation(api.project.updateProject, {
      projectId,
      organizationAccess: "viewer",
    });
    await expectConvexError(
      () => grant(member, ownerKeys.publicKey),
      ErrorCode.INVALID_RESOURCE_STATE,
    );
    await expectConvexError(
      () => grant(member, otherKeys.publicKey, 2),
      ErrorCode.INVALID_RESOURCE_STATE,
    );
    expect(await grant(member, otherKeys.publicKey)).toEqual({ granted: 1 });
    expect(await grant(member, otherKeys.publicKey)).toEqual({ granted: 0 });
  });

  test("viewers read, editors change contents, admins manage", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const admin = await createAccount("admin@acme.test");
    const member = await createAccount("member@acme.test");
    const outsider = await createAccount("outsider@else.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, admin, "admin");
    await join(organizationId, member);
    const { projectId, projectKey } = await createProject(owner, organizationId);
    const { environmentId } = await addSecret(owner, projectId, projectKey);
    await grantAll(owner);

    // An account that the owner can't find gets the answer of an email without an account. In an
    // organization's project it names the invitation, which is the step that helps there.
    for (const userEmail of ["nobody@else.test", outsider.email]) {
      await expectConvexError(
        () =>
          owner.asUser.action(api.projectShare.shareProject, {
            projectId,
            userEmail,
            encryptedProjectKey: "wrapped",
          }),
        ErrorCode.USER_NOT_FOUND,
        UNKNOWN_MEMBER_MESSAGE,
      );
    }
    await outsider.asUser.mutation(api.user.allowKeyLookup, { email: owner.email });
    await expectConvexError(
      () => share(owner, outsider, projectId, projectKey),
      ErrorCode.INVALID_OPERATION,
      "Invite them",
    );
    const shareId = await share(admin, member, projectId, projectKey);
    const write = (account: Account, key: string) =>
      account.asUser.mutation(api.secret.createSecret, {
        environmentId,
        key,
        encryptedValue: "ciphertext",
        valueType: "string",
      });

    await expectConvexError(() => write(member, "A"), ErrorCode.INSUFFICIENT_PERMISSION);
    await expectConvexError(
      () => member.asUser.mutation(api.projectShare.setShareRole, { shareId, role: "editor" }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    await admin.asUser.mutation(api.projectShare.setShareRole, { shareId, role: "editor" });
    await write(member, "A");
    await write(admin, "B");

    // Editors change contents, not who may read them.
    await expectConvexError(
      () =>
        member.asUser.mutation(api.environment.setEnvironmentProtection, {
          environmentId,
          isProtected: true,
        }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    await expectConvexError(
      () => member.asUser.query(api.projectShare.listActiveProjectSharesByProject, { projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    await admin.asUser.mutation(api.environment.setEnvironmentProtection, {
      environmentId,
      isProtected: true,
    });

    const { shares } = await admin.asUser.query(api.projectShare.listActiveProjectSharesByProject, {
      projectId,
    });
    expect(Object.fromEntries(shares.map((entry) => [entry.userEmail, entry.role]))).toEqual({
      "admin@acme.test": "admin",
      "member@acme.test": "editor",
    });

    // An admin would only be offered the key again, so taking it away is refused.
    const adminShare = shares.find((entry) => entry.userEmail === "admin@acme.test")!;
    await expectConvexError(
      () => owner.asUser.action(api.projectShare.revokeShare, { shareId: adminShare.id }),
      ErrorCode.INVALID_OPERATION,
    );
  });

  test("lists each person who last changed a live secret once", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const member = await createAccount("member@acme.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);
    const { projectId, projectKey } = await createProject(owner, organizationId);
    const { environmentId } = await addSecret(owner, projectId, projectKey);
    await share(owner, member, projectId, projectKey, "editor");

    const write = async (account: Account, key: string) =>
      (
        await account.asUser.mutation(api.secret.createSecret, {
          environmentId,
          key,
          encryptedValue: "ciphertext",
          valueType: "string",
        })
      ).id;
    const editors = async (account: Account) => {
      const list = await account.asUser.query(api.environment.listSecretEditors, { environmentId });
      return list.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
    };
    const ownerEntry = { userId: owner.id, email: "owner@acme.test" };
    const memberEntry = { userId: member.id, email: "member@acme.test" };

    await write(owner, "A");
    const secretId = await write(member, "B");
    expect(await editors(owner)).toEqual([memberEntry, ownerEntry]);
    expect(await editors(member)).toEqual([memberEntry, ownerEntry]);

    await member.asUser.mutation(api.secret.deleteSecret, { secretId });
    expect(await editors(owner)).toEqual([ownerEntry]);

    await write(member, "C");
    expect(await editors(owner)).toEqual([memberEntry, ownerEntry]);
  });

  test("personal projects stay read-only for the people they are shared with", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys, { hasPro: true });
    const friend = await createAccount("friend@else.test");
    const { projectId, projectKey } = await createProject(owner, undefined);
    const { environmentId } = await addSecret(owner, projectId, projectKey);
    await expectConvexError(
      () => share(owner, friend, projectId, projectKey, "editor"),
      ErrorCode.INVALID_OPERATION,
    );
    await friend.asUser.mutation(api.user.allowKeyLookup, { email: owner.email });
    const shareId = await share(owner, friend, projectId, projectKey);
    await expectConvexError(
      () => owner.asUser.mutation(api.projectShare.setShareRole, { shareId, role: "editor" }),
      ErrorCode.INVALID_OPERATION,
    );
    await expectConvexError(
      () => friend.asUser.mutation(api.folder.createFolder, { environmentId, name: "x" }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
  });

  test("an admin rotates the key without locking the owner out", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const admin = await createAccount("admin@acme.test");
    const member = await createAccount("member@acme.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, admin, "admin");
    await join(organizationId, member);
    const { projectId, projectKey } = await createProject(owner, organizationId);
    await addSecret(owner, projectId, projectKey);
    await grantAll(owner);
    const shareId = await share(owner, member, projectId, projectKey);

    const { ownerPublicKey, ownerId } = await admin.asUser.query(api.project.getProject, {
      projectId,
    });
    const { shares } = await admin.asUser.query(api.projectShare.listActiveProjectSharesByProject, {
      projectId,
    });
    const payload = await buildRotationPayload({
      revokedShareId: shareId,
      currentProjectKey: projectKey,
      ownerPublicKey: ownerPublicKey!,
      shares: shares.map((s) => ({ id: s.id, email: s.userEmail, publicKey: s.userPublicKey })),
      serviceAccounts: [],
      secrets: await admin.asUser.query(api.secret.getAllSecretsForProject, { projectId }),
    });
    const args = {
      shareId,
      newEncryptedProjectKey: payload.newEncryptedProjectKey,
      rewrappedShares: payload.rewrappedShares.map((entry) => ({
        ...entry,
        shareId: entry.shareId as Id<"projectShare">,
      })),
      reEncryptedSecrets: payload.reEncryptedSecrets.map((entry) => ({
        ...entry,
        secretId: entry.secretId as Id<"secret">,
      })),
    };
    // A client from before organization projects would have wrapped it for the admin.
    await expectConvexError(
      () => admin.asUser.action(api.projectShare.revokeShareWithRotation, args),
      ErrorCode.INVALID_OPERATION,
      "Update Relic",
    );
    await admin.asUser.action(api.projectShare.revokeShareWithRotation, {
      ...args,
      wrappedForOwnerId: ownerId,
    });

    expect(await readValue(owner, projectId)).toBe(SECRET_VALUE);
    expect(await readValue(admin, projectId)).toBe(SECRET_VALUE);
    await expectConvexError(
      () => member.asUser.query(api.project.getProject, { projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
  });

  test("a lapsed plan leaves projects readable and stops changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const owner = await createAccount("owner@acme.test", ownerKeys);
      const organizationId = await createOrganization(owner);
      const { projectId, projectKey } = await createProject(owner, organizationId);
      const { environmentId } = await addSecret(owner, projectId, projectKey);
      await t.mutation(internal.organizationProject._setOrganizationPlan, {
        organizationId,
        plan: null,
      });
      const createFolder = (name: string) =>
        owner.asUser.mutation(api.folder.createFolder, { environmentId, name });

      const { id: folderId } = await createFolder("during-grace");
      vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
      expect(await readValue(owner, projectId)).toBe(SECRET_VALUE);
      await expectConvexError(() => createFolder("after"), ErrorCode.TEAM_PLAN_REQUIRED);
      await expectConvexError(
        () => owner.asUser.mutation(api.project.updateProject, { projectId, name: "renamed" }),
        ErrorCode.TEAM_PLAN_REQUIRED,
      );
      // Removing data stays possible, as it is for an account without a plan.
      await owner.asUser.mutation(api.folder.deleteFolder, { folderId });
      await expectConvexError(
        () => createProject(owner, organizationId, "none", "another"),
        ErrorCode.TEAM_PLAN_REQUIRED,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  test("the organization's plan covers members without a plan of their own", async () => {
    vi.stubEnv("NEW_PRICING_LAUNCHED_AT", new Date(Date.now() - 60_000).toISOString());
    try {
      const owner = await createAccount("owner@acme.test", ownerKeys);
      const organizationId = await createOrganization(owner);
      expect(await owner.asUser.query(api.user.getCurrentUser, {})).toMatchObject({
        hasPro: false,
        planName: "Team",
        canWrite: true,
      });

      const { projectId, projectKey } = await createProject(owner, organizationId, "editor");
      const { environmentId } = await addSecret(owner, projectId, projectKey);
      // More people than the two that Pro includes.
      const members = [];
      for (const name of ["one", "two", "three"]) {
        const member = await createAccount(`${name}@acme.test`);
        await join(organizationId, member);
        await share(owner, member, projectId, projectKey);
        members.push(member);
      }
      await members[2]!.asUser.mutation(api.folder.createFolder, { environmentId, name: "api" });
      await owner.asUser.mutation(api.project.updateProject, { projectId, name: "Renamed" });
      const personal = await owner.asUser.action(api.project.createProject, {
        name: "personal",
        encryptedProjectKey: "wrapped-key",
      });
      expect(personal.status).toBe("requiresProPlan");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("a personal project moves in once everyone on it is a member", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys, { hasPro: true });
    const colleague = await createAccount("colleague@acme.test");
    const organizationId = await createOrganization(owner);
    const { projectId, projectKey } = await createProject(owner, undefined);
    await addSecret(owner, projectId, projectKey);
    await colleague.asUser.mutation(api.user.allowKeyLookup, { email: owner.email });
    await share(owner, colleague, projectId, projectKey);
    const move = (account: Account) =>
      account.asUser.mutation(api.project.moveProjectToOrganization, {
        projectId,
        organizationId,
        organizationAccess: "editor",
      });

    await expectConvexError(() => move(owner), ErrorCode.INVALID_OPERATION, "colleague@acme.test");
    await join(organizationId, colleague);
    await expectConvexError(() => move(colleague), ErrorCode.INSUFFICIENT_PERMISSION);
    await move(owner);

    expect(await readValue(colleague, projectId)).toBe(SECRET_VALUE);
    const moved = await colleague.asUser.query(api.project.getProject, { projectId });
    expect(moved).toMatchObject({ role: "editor", canEdit: true, canManage: false });
    const overview = await owner.asUser.query(api.billing.getBillingOverview, {});
    expect(overview.projects.active).toBe(0);
  });
});

describe("leaving an organization", () => {
  test("hands the owner's projects to an admin and queues a rotation", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const creator = await createAccount("creator@acme.test");
    const viewer = await createAccount("viewer@acme.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, viewer);
    await join(organizationId, creator);
    const { projectId, projectKey } = await createProject(creator, organizationId, "viewer");
    await addSecret(creator, projectId, projectKey);
    const personal = await createProject(creator, undefined, undefined, "mine");

    const remove = () =>
      asSignedIn(owner, (auth, headers) =>
        auth.api.removeMember({
          headers,
          body: { organizationId, memberIdOrEmail: creator.email },
        }),
      );
    // Nobody else can open it yet, so removing them would lose the secrets.
    await expect(remove()).rejects.toMatchObject({ body: { code: "MEMBER_HOLDS_PROJECTS" } });

    await grantAll(creator);
    await remove();

    const project = await t.run((ctx) => ctx.db.get(projectId));
    expect(project?.ownerId).toBe(owner.id);
    expect(project?.shareUsageCount).toBe(1);
    expect(await readValue(owner, projectId)).toBe(SECRET_VALUE);
    await expectConvexError(
      () => creator.asUser.query(api.project.getProject, { projectId }),
      ErrorCode.INSUFFICIENT_PERMISSION,
    );
    const { rotations } = await owner.asUser.query(api.organization.listPendingKeyRotations, {});
    expect(rotations).toMatchObject([{ projectId, revokedUserId: creator.id }]);
    expect((await t.run((ctx) => ctx.db.get(personal.projectId)))?.ownerId).toBe(creator.id);
    expect((await listEmails(t)).slice(-2)).toMatchObject([
      { to: creator.email, data: { kind: EmailKind.AccessRemoved, organizationName: "Acme" } },
      {
        to: owner.email,
        data: {
          kind: EmailKind.KeyRotationNeeded,
          removedEmail: creator.email,
          projects: [{ isNewOwner: true }],
        },
      },
    ]);
  });

  test("leaving by yourself takes away the same access as being removed", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const member = await createAccount("member@acme.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, member);
    const { projectId, projectKey } = await createProject(owner, organizationId);
    await share(owner, member, projectId, projectKey);

    await asSignedIn(member, (auth, headers) =>
      auth.api.leaveOrganization({ headers, body: { organizationId } }),
    );
    const shares = await t.run((ctx) =>
      ctx.db
        .query("projectShare")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect(),
    );
    expect(shares.every((entry) => entry.revokedAt !== undefined)).toBe(true);
    const { rotations } = await owner.asUser.query(api.organization.listPendingKeyRotations, {});
    expect(rotations).toHaveLength(1);
    const kinds = (await listEmails(t)).map(({ data }) => data.kind);
    expect(kinds).toContain(EmailKind.KeyRotationNeeded);
    expect(kinds).not.toContain(EmailKind.AccessRemoved);
  });

  test("deleting an account keeps the organization's projects", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const creator = await createAccount("creator@acme.test");
    const organizationId = await createOrganization(owner);
    await join(organizationId, creator);
    const shared = await createProject(creator, organizationId);
    await addSecret(creator, shared.projectId, shared.projectKey);
    const personal = await createProject(creator, undefined, undefined, "mine");
    await grantAll(creator);

    vi.useFakeTimers();
    try {
      await creator.asUser.action(api.user.deleteAccount, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    } finally {
      vi.useRealTimers();
    }

    expect(await t.run((ctx) => ctx.db.get(personal.projectId))).toBeNull();
    expect(await readValue(owner, shared.projectId)).toBe(SECRET_VALUE);
    const settings = await owner.asUser.query(api.organization.getOrganizationSettings, {});
    expect(settings.selected?.members.map((member) => member.email)).toEqual(["owner@acme.test"]);
  });

  test("an organization with active projects can't be deleted", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const organizationId = await createOrganization(owner);
    const { projectId } = await createProject(owner, organizationId);
    const remove = () =>
      asSignedIn(owner, (auth, headers) =>
        auth.api.deleteOrganization({ headers, body: { organizationId } }),
      );
    await expect(remove()).rejects.toMatchObject({ body: { code: "ORGANIZATION_HAS_PROJECTS" } });

    await owner.asUser.action(api.project.archiveProject, { projectId });
    await remove();
    expect((await t.run((ctx) => ctx.db.get(projectId)))?.organizationId).toBeUndefined();
  });
});

describe("invitations", () => {
  test("an admin invites, and only the invited address can accept", async () => {
    const owner = await createAccount("owner@acme.test", ownerKeys);
    const invited = await createAccount("invited@acme.test");
    const other = await createAccount("other@acme.test");
    const organizationId = await createOrganization(owner);

    const invite = (account: Account, email: string) =>
      asSignedIn(account, (auth, headers) =>
        auth.api.createInvitation({ headers, body: { organizationId, email, role: "member" } }),
      );
    const invitation = await invite(owner, "Invited@acme.test");
    expect((await listEmails(t))[0]).toMatchObject({
      to: "invited@acme.test",
      data: { organizationName: "Acme", invitationId: invitation.id },
    });

    const settings = await owner.asUser.query(api.organization.getOrganizationSettings, {});
    expect(settings.selected?.invitations).toMatchObject([
      { id: invitation.id, email: "invited@acme.test", role: "member" },
    ]);

    const accept = (account: Account) =>
      asSignedIn(account, (auth, headers) =>
        auth.api.acceptInvitation({ headers, body: { invitationId: invitation.id } }),
      );
    await expect(accept(other)).rejects.toMatchObject({ statusCode: 403 });
    await accept(invited);
    expect((await listEmails(t)).at(-1)).toMatchObject({
      to: owner.email,
      data: { kind: EmailKind.InvitationAccepted, memberEmail: invited.email, role: "member" },
    });
    await expect(invite(invited, "someone@acme.test")).rejects.toMatchObject({ statusCode: 403 });

    const joined = await invited.asUser.query(api.organization.getOrganizationSettings, {});
    expect(joined.selected).toMatchObject({ isAdmin: false, invitations: [] });
  });
});
