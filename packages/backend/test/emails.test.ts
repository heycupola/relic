import { describe, expect, test } from "vitest";
import type { EmailData } from "../convex/lib/emails/data";
import { renderEmail } from "../convex/lib/emails/render";
import { EmailKind } from "../convex/lib/types";

const AT = Date.UTC(2026, 11, 28, 13, 22);
const DAY_MS = 24 * 60 * 60 * 1000;
const team = { organizationId: "org_1", organizationName: "Acme" };
const target = { projectName: "storefront", environmentName: "production", folderName: "api" };

/** One of each kind, so a new kind can't be added without a template that renders. */
const SAMPLES: { [K in EmailKind]: Extract<EmailData, { kind: K }> } = {
  [EmailKind.AccessDecided]: {
    kind: EmailKind.AccessDecided,
    ...target,
    requestId: "request_1",
    decision: "approved",
    deciderName: "Deniz",
    isProtectedRead: false,
    expiresAt: AT,
  },
  [EmailKind.AccessRemoved]: { kind: EmailKind.AccessRemoved, projectName: "storefront" },
  [EmailKind.AccessRequested]: {
    kind: EmailKind.AccessRequested,
    ...target,
    requestId: "request_1",
    requesterName: "Mert",
    requesterEmail: "mert@acme.test",
    keys: ["DATABASE_URL"],
    durationMs: 30 * 60 * 1000,
    reason: "Fix the checkout",
  },
  [EmailKind.AccessRestricted]: {
    kind: EmailKind.AccessRestricted,
    userName: "Deniz",
    ownedProjectCount: 2,
    sharedProjectCount: 1,
    readOnly: true,
  },
  [EmailKind.AccountDeleted]: {
    kind: EmailKind.AccountDeleted,
    userName: "Deniz",
    projectsDeleted: 1,
    sharesRevoked: 0,
  },
  [EmailKind.AuditWebhookFailing]: {
    kind: EmailKind.AuditWebhookFailing,
    host: "siem.acme.test",
    error: "HTTP 503",
  },
  [EmailKind.CollaboratorAdded]: {
    kind: EmailKind.CollaboratorAdded,
    userName: "Mert",
    projectName: "storefront",
    ownerName: "Deniz",
  },
  [EmailKind.CredentialCreated]: {
    kind: EmailKind.CredentialCreated,
    type: "api-key",
    name: "CI",
    createdAt: AT,
  },
  [EmailKind.CredentialsExpiring]: {
    kind: EmailKind.CredentialsExpiring,
    credentials: [{ type: "api-key", name: "CI", expiresAt: AT }],
  },
  [EmailKind.DeviceSignedIn]: { kind: EmailKind.DeviceSignedIn, at: AT },
  [EmailKind.DeviceUnlocked]: { kind: EmailKind.DeviceUnlocked, deviceName: "laptop", at: AT },
  [EmailKind.EnvironmentShared]: {
    kind: EmailKind.EnvironmentShared,
    ownerName: "Deniz",
    projectName: "storefront",
    environmentName: "staging",
    shareId: "share_1",
    keyCount: 3,
  },
  [EmailKind.FreePlanEnding]: {
    kind: EmailKind.FreePlanEnding,
    userName: "Deniz",
    endsAt: AT,
    priceUsd: 12,
    yearlyPriceUsd: 120,
    trialDays: 7,
  },
  [EmailKind.GracePeriodEnding]: {
    kind: EmailKind.GracePeriodEnding,
    endsAt: AT,
    readOnlyAfter: true,
  },
  [EmailKind.GracePeriodStarted]: {
    kind: EmailKind.GracePeriodStarted,
    userName: "Deniz",
    daysRemaining: 7,
  },
  [EmailKind.InvitationAccepted]: {
    kind: EmailKind.InvitationAccepted,
    memberName: "Mert",
    memberEmail: "mert@acme.test",
    ...team,
    role: "member",
  },
  [EmailKind.KeyRotationNeeded]: {
    kind: EmailKind.KeyRotationNeeded,
    removedEmail: "mert@acme.test",
    projects: [{ name: "storefront", isNewOwner: false }],
  },
  [EmailKind.OrganizationInvitation]: {
    kind: EmailKind.OrganizationInvitation,
    inviterName: "Deniz",
    organizationName: "Acme",
    invitationId: "a/b",
  },
  [EmailKind.PasskeyChanged]: {
    kind: EmailKind.PasskeyChanged,
    change: "added",
    name: "Laptop",
    at: AT,
  },
  [EmailKind.PasskeyUnlockAdded]: {
    kind: EmailKind.PasskeyUnlockAdded,
    name: "Laptop",
    at: AT,
  },
  [EmailKind.PasswordChanged]: { kind: EmailKind.PasswordChanged, at: AT },
  [EmailKind.PlanUpgraded]: { kind: EmailKind.PlanUpgraded, userName: "Deniz" },
  [EmailKind.ProjectTransferred]: {
    kind: EmailKind.ProjectTransferred,
    projectId: "project_1",
    projectName: "storefront",
  },
  [EmailKind.ProtectedEnvironmentOverride]: {
    kind: EmailKind.ProtectedEnvironmentOverride,
    userName: "Deniz",
    ...target,
    requesterName: "Mert",
    requesterEmail: "mert@acme.test",
    reason: "Checkout is down",
    expiresAt: AT,
  },
  [EmailKind.RecoveryCodeChanged]: {
    kind: EmailKind.RecoveryCodeChanged,
    change: "created",
    at: AT,
  },
  [EmailKind.RecoveryReminder]: { kind: EmailKind.RecoveryReminder },
  [EmailKind.RotationDigest]: {
    kind: EmailKind.RotationDigest,
    userName: "Deniz",
    overdue: [
      {
        key: "DATABASE_URL",
        projectName: "storefront",
        environmentName: "production",
        ageDays: 95,
        rotateEveryDays: 90,
      },
    ],
    overdueCount: 1,
    dueSoonCount: 0,
  },
  [EmailKind.SetupReminder]: { kind: EmailKind.SetupReminder },
  [EmailKind.TeamStarted]: {
    kind: EmailKind.TeamStarted,
    ...team,
    people: 3,
    monthlyPriceUsd: 30,
  },
  [EmailKind.TrialEnded]: { kind: EmailKind.TrialEnded },
  [EmailKind.TrialEnding]: {
    kind: EmailKind.TrialEnding,
    endsAt: AT + 2 * DAY_MS,
    priceUsd: 12,
    interval: "month",
  },
  [EmailKind.Welcome]: { kind: EmailKind.Welcome, userName: "Deniz" },
};

describe("email templates", () => {
  test.each(Object.values(EmailKind))("%s renders without gaps or a greeting", async (kind) => {
    const { subject, html } = await renderEmail(SAMPLES[kind]);
    expect(subject.length).toBeGreaterThan(5);
    expect(html).toContain("support@withrelic.com");
    expect(`${subject} ${html}`).not.toMatch(/undefined|\[object|NaN|Invalid Date/);
    expect(html).not.toMatch(/\b(Hi|Hello|Dear) /);
  });

  test("names that other people chose can't add markup, links or a wall of text", async () => {
    const { subject, html } = await renderEmail({
      ...SAMPLES[EmailKind.OrganizationInvitation],
      inviterName: "<img src=x>",
      organizationName: `https://evil.example\r\nBcc: x ${"long ".repeat(50)}`,
    });
    expect(html).not.toContain("<img src=x>");
    expect(`${subject}${html}`).not.toContain("https://evil.example");
    expect(html).not.toContain("evil.example");
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject.length).toBeLessThan(120);
    expect(html).toContain("/invite/a%2Fb");
  });

  test("a password reset says what opened the key", async () => {
    const changed = { kind: EmailKind.PasswordChanged, at: AT } as const;
    const plain = await renderEmail(changed);
    expect(plain.subject).toBe("Your master password was changed");
    expect(plain.html).not.toContain("Opened with");
    for (const [resetWith, text] of [
      ["recovery_code", "Recovery code"],
      ["passkey", "Passkey"],
      ["device", "A device that had your key"],
    ] as const) {
      const { subject, html } = await renderEmail({ ...changed, resetWith });
      expect(subject).toBe("Your master password was reset");
      expect(html).toContain(text);
    }
  });

  test("a key rotation names what stopped working", async () => {
    const rotated = { kind: EmailKind.PasswordChanged, at: AT } as const;
    const text = async (removed: ("recovery_code" | "passkey")[]) =>
      (await renderEmail({ ...rotated, removed })).html.replace(/<!--.*?-->/g, "");
    expect(await text([])).not.toContain("no longer open");
    expect(await text(["recovery_code"])).toContain("your recovery code no longer opens your");
    expect(await text(["passkey"])).toContain("your passkeys no longer open your");
    expect(await text(["passkey", "recovery_code"])).toContain(
      "your recovery code and your passkeys no longer open your",
    );
  });

  test("a recovery code email fits what happened to the code", async () => {
    const at = (change: "created" | "replaced" | "removed") =>
      renderEmail({ kind: EmailKind.RecoveryCodeChanged, change, at: AT });
    expect((await at("created")).html).toContain("without your master password");
    expect((await at("replaced")).html).toContain("The old one no longer works");
    const removed = await at("removed");
    expect(removed.subject).toBe("Your recovery code was removed");
    expect(removed.html).toContain("no longer opens your secrets");
    expect(removed.html).not.toContain("keep it somewhere safe");
  });

  test("the name that a waiting device gives itself is only text", async () => {
    const { subject, html } = await renderEmail({
      kind: EmailKind.DeviceUnlocked,
      deviceName: "<b>https://evil.example</b>",
      at: AT,
    });
    expect(html).not.toContain("<b>");
    expect(`${subject}${html}`).not.toContain("://evil.example");
  });

  test("plan emails name the organization when it is about its Team plan", async () => {
    const ended = { kind: EmailKind.TrialEnded, paymentFailed: true } as const;
    expect((await renderEmail(ended)).subject).toBe("Your Pro trial has ended");
    const { subject, html } = await renderEmail({ ...ended, ...team });
    expect(subject).toBe("Your Team trial has ended");
    expect(html).toContain("Acme");
    expect(html).toContain("Update card");
  });
});
