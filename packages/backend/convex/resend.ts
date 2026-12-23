import { Resend as ResendComponent } from "@convex-dev/resend";
import { render } from "@react-email/render";
import { Resend } from "resend";
import { components } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import {
  AccessRestrictedEmail,
  AccountDeletedEmail,
  CollaboratorAddedEmail,
  FreePlanEndingEmail,
  GracePeriodStartedEmail,
  OrganizationInvitationEmail,
  PlanUpgradedEmail,
  ProtectedEnvironmentOverrideEmail,
  RotationDigestEmail,
  type RotationDigestItem,
  WelcomeEmail,
} from "./lib/emails/index";
import { createLogger } from "./lib/logger";
import { getSiteUrl } from "./lib/site";
import { EmailKind } from "./lib/types";

const log = createLogger("resend");

let _resendSdk: Resend | null = null;

export function getResendSdk(): Resend {
  if (!_resendSdk) {
    _resendSdk = new Resend(process.env.RESEND_API_KEY);
  }
  return _resendSdk;
}

export const resend: ResendComponent = new ResendComponent(components.resend, {});

const FROM_EMAIL_ADDRESS = process.env.FROM_EMAIL_ADDRESS || "Relic <notifications@withrelic.com>";
const FROM_EMAIL_ADDRESS_PERSONAL =
  process.env.FROM_EMAIL_ADDRESS_PERSONAL || "Can from Relic <can@withrelic.com>";
export const getUpgradeUrl = () => `${getSiteUrl()}/dashboard?action=upgrade`;
export const getDashboardUrl = () => `${getSiteUrl()}/dashboard`;

type EmailData =
  | {
      kind: EmailKind.AccessRestricted;
      userName: string;
      ownedProjectCount: number;
      sharedProjectCount: number;
      readOnly?: boolean;
    }
  | {
      kind: EmailKind.AccountDeleted;
      userName: string;
      projectsDeleted: number;
      sharesRevoked: number;
    }
  | {
      kind: EmailKind.CollaboratorAdded;
      userName: string;
      projectName: string;
      ownerName: string;
    }
  | {
      kind: EmailKind.GracePeriodStarted;
      userName: string;
      daysRemaining: number;
      readOnlyAfter?: boolean;
    }
  | {
      kind: EmailKind.FreePlanEnding;
      userName: string;
      endsAt: number;
      priceUsd: number;
      yearlyPriceUsd: number;
      trialDays: number;
    }
  | {
      kind: EmailKind.OrganizationInvitation;
      inviterName: string;
      organizationName: string;
      invitationId: string;
    }
  | {
      kind: EmailKind.PlanUpgraded;
      userName: string;
      sharesPerProject?: number;
      trialEndsAt?: number;
    }
  | {
      kind: EmailKind.ProtectedEnvironmentOverride;
      userName: string;
      projectName: string;
      environmentName: string;
      folderName?: string;
      requesterName: string;
      requesterEmail: string;
      reason: string;
      expiresAt: number;
    }
  | {
      kind: EmailKind.RotationDigest;
      userName: string;
      overdue: RotationDigestItem[];
      overdueCount: number;
      dueSoonCount: number;
    }
  | {
      kind: EmailKind.Welcome;
      userName: string;
    };

async function renderEmailTemplate(data: EmailData): Promise<string> {
  switch (data.kind) {
    case EmailKind.AccessRestricted:
      return await render(
        AccessRestrictedEmail({
          userName: data.userName,
          ownedProjectCount: data.ownedProjectCount,
          sharedProjectCount: data.sharedProjectCount,
          readOnly: data.readOnly,
          upgradeUrl: getUpgradeUrl(),
        }),
      );
    case EmailKind.AccountDeleted:
      return await render(
        AccountDeletedEmail({
          userName: data.userName,
          projectsDeleted: data.projectsDeleted,
          sharesRevoked: data.sharesRevoked,
        }),
      );
    case EmailKind.CollaboratorAdded:
      return await render(
        CollaboratorAddedEmail({
          userName: data.userName,
          projectName: data.projectName,
          ownerName: data.ownerName,
          dashboardUrl: getDashboardUrl(),
        }),
      );
    case EmailKind.GracePeriodStarted:
      return await render(
        GracePeriodStartedEmail({
          userName: data.userName,
          daysRemaining: data.daysRemaining,
          readOnlyAfter: data.readOnlyAfter,
          upgradeUrl: getUpgradeUrl(),
        }),
      );
    case EmailKind.FreePlanEnding:
      return await render(
        FreePlanEndingEmail({
          userName: data.userName,
          endsAt: data.endsAt,
          priceUsd: data.priceUsd,
          yearlyPriceUsd: data.yearlyPriceUsd,
          trialDays: data.trialDays,
          upgradeUrl: getUpgradeUrl(),
        }),
      );
    case EmailKind.OrganizationInvitation:
      return await render(
        OrganizationInvitationEmail({
          inviterName: data.inviterName,
          organizationName: data.organizationName,
          inviteUrl: `${getSiteUrl()}/invite/${encodeURIComponent(data.invitationId)}`,
        }),
      );
    case EmailKind.PlanUpgraded:
      return await render(
        PlanUpgradedEmail({
          userName: data.userName,
          sharesPerProject: data.sharesPerProject,
          trialEndsAt: data.trialEndsAt,
          dashboardUrl: getDashboardUrl(),
        }),
      );
    case EmailKind.ProtectedEnvironmentOverride:
      return await render(
        ProtectedEnvironmentOverrideEmail({
          userName: data.userName,
          projectName: data.projectName,
          environmentName: data.environmentName,
          folderName: data.folderName,
          requesterName: data.requesterName,
          requesterEmail: data.requesterEmail,
          reason: data.reason,
          expiresAt: data.expiresAt,
          dashboardUrl: getDashboardUrl(),
        }),
      );
    case EmailKind.RotationDigest:
      return await render(
        RotationDigestEmail({
          userName: data.userName,
          overdue: data.overdue,
          overdueCount: data.overdueCount,
          dueSoonCount: data.dueSoonCount,
          dashboardUrl: getDashboardUrl(),
          settingsUrl: `${getDashboardUrl()}/settings`,
        }),
      );
    case EmailKind.Welcome:
      return await render(
        WelcomeEmail({
          userName: data.userName,
          dashboardUrl: getDashboardUrl(),
        }),
      );
  }
}

function getFromAddress(kind: EmailKind): string {
  return kind === EmailKind.Welcome ? FROM_EMAIL_ADDRESS_PERSONAL : FROM_EMAIL_ADDRESS;
}

function getEmailSubject(kind: EmailKind): string {
  switch (kind) {
    case EmailKind.AccessRestricted:
      return "Your Relic access has been restricted";
    case EmailKind.AccountDeleted:
      return "Your Relic account has been deleted";
    case EmailKind.CollaboratorAdded:
      return "You've been added to a project";
    case EmailKind.FreePlanEnding:
      return "The Relic Free plan is ending";
    case EmailKind.GracePeriodStarted:
      return "Your Relic plan has changed";
    case EmailKind.OrganizationInvitation:
      return "You've been invited to an organization on Relic";
    case EmailKind.PlanUpgraded:
      return "Welcome to Relic Pro";
    case EmailKind.ProtectedEnvironmentOverride:
      return "Break-glass access to a protected environment";
    case EmailKind.RotationDigest:
      return "Secrets due for rotation";
    case EmailKind.Welcome:
      return "Welcome to Relic";
  }
}

export const sendEmail = async (
  ctx: ActionCtx,
  userId: string,
  to: string,
  data: EmailData,
): Promise<{ emailId: string }> => {
  if (!process.env.RESEND_API_KEY) {
    return { emailId: "skipped" };
  }

  const from = getFromAddress(data.kind);
  const subject = getEmailSubject(data.kind);
  const html = await renderEmailTemplate(data);

  const emailId = await resend.sendEmailManually(
    ctx,
    { from, to, subject },
    async (idempotencyKey: string) => {
      const { data: resendData, error } = await getResendSdk().emails.send({
        from,
        to,
        subject,
        html,
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        tags: [
          { name: "userId", value: userId },
          { name: "kind", value: data.kind },
          { name: "emailId", value: idempotencyKey },
        ],
      });

      if (error) {
        log.error("Resend API error", { kind: data.kind, to, error: error.message });
        throw new Error(`Failed to send: ${error.message}`);
      }

      if (!resendData?.id) {
        log.error("No email ID returned from Resend", { kind: data.kind, to });
        throw new Error("No email ID returned from Resend");
      }

      return resendData.id;
    },
  );

  log.info("Email sent", { kind: data.kind, to, emailId });

  return { emailId };
};

export const sendEmailDirect = async (
  to: string,
  data: EmailData,
): Promise<{ emailId: string }> => {
  if (!process.env.RESEND_API_KEY) {
    return { emailId: "skipped" };
  }

  const from = getFromAddress(data.kind);
  const subject = getEmailSubject(data.kind);
  const html = await renderEmailTemplate(data);

  const { data: resendData, error } = await getResendSdk().emails.send({
    from,
    to,
    subject,
    html,
    tags: [{ name: "kind", value: data.kind }],
  });

  if (error) {
    log.error("Direct email send error", { kind: data.kind, to, error: error.message });
    return { emailId: "failed" };
  }

  log.info("Direct email sent", { kind: data.kind, to, emailId: resendData?.id });
  return { emailId: resendData?.id || "unknown" };
};
