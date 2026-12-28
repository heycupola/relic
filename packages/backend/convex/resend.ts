import { Resend as ResendComponent } from "@convex-dev/resend";
import { Resend } from "resend";
import { components } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import type { EmailData } from "./lib/emails/data";
import { renderEmail } from "./lib/emails/render";
import { createLogger } from "./lib/logger";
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

const PERSONAL_KINDS: EmailKind[] = [EmailKind.Welcome, EmailKind.SetupReminder];

function getFromAddress(kind: EmailKind): string {
  return PERSONAL_KINDS.includes(kind) ? FROM_EMAIL_ADDRESS_PERSONAL : FROM_EMAIL_ADDRESS;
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
  const { subject, html } = await renderEmail(data);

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
  const { subject, html } = await renderEmail(data);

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
