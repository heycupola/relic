"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountHeading, AccountLoading, AccountShell } from "@/components/account-shell";
import { DotSpinner } from "@/components/dot-spinner";
import { StatusBox } from "@/components/status-box";
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { primaryButton, secondaryButton } from "@/lib/styles";

interface Invitation {
  organizationName: string;
  inviterEmail: string;
}

export default function InvitePage() {
  const { t } = useI18n();
  const router = useRouter();
  const invitationId = useParams<{ invitationId: string }>()?.invitationId ?? "";
  const { data: session } = authClient.useSession();
  const email = session?.user.email ?? "";
  // Undefined while loading, null when it can't be used by this account.
  const [invitation, setInvitation] = useState<Invitation | null | undefined>(undefined);
  const [pending, setPending] = useState<"accept" | "decline" | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "invite" });
  }, []);

  useEffect(() => {
    let cancelled = false;
    authClient.organization
      .getInvitation({ query: { id: invitationId } })
      .then((result) => {
        if (!cancelled) setInvitation(result.data ?? null);
      })
      .catch(() => {
        if (!cancelled) setInvitation(null);
      });
    return () => {
      cancelled = true;
    };
  }, [invitationId, email]);

  const respond = async (answer: "accept" | "decline") => {
    if (pending) return;
    setPending(answer);
    setFailed(false);
    try {
      const result =
        answer === "accept"
          ? await authClient.organization.acceptInvitation({ invitationId })
          : await authClient.organization.rejectInvitation({ invitationId });
      if (result.error) throw new Error(result.error.message);
      trackWebEvent("web_invitation_answered", { answer });
      router.replace(answer === "accept" ? "/dashboard/organization" : "/dashboard");
    } catch {
      setFailed(true);
      setPending(null);
    }
  };

  const switchAccount = async () => {
    await authClient.signOut();
    window.location.replace(
      `/login?returnUrl=${encodeURIComponent(`/invite/${encodeURIComponent(invitationId)}`)}`,
    );
  };

  if (invitation === undefined) {
    return (
      <AccountShell className="items-center">
        <AccountLoading>{t("account.invite.loading")}</AccountLoading>
      </AccountShell>
    );
  }

  if (invitation === null) {
    return (
      <AccountShell>
        <AccountHeading
          title={t("account.invite.invalidTitle")}
          description={t("account.invite.invalidText", { email })}
        />
        <button
          type="button"
          onClick={() => void switchAccount()}
          className={`min-h-11 px-5 text-sm ${primaryButton}`}
        >
          {t("account.invite.switch")}
        </button>
      </AccountShell>
    );
  }

  return (
    <AccountShell>
      <AccountHeading
        title={t("account.invite.title", { organization: invitation.organizationName })}
        description={t("account.invite.text", { inviter: invitation.inviterEmail, email })}
      />
      {failed && <StatusBox variant="error">{t("org.actionError")}</StatusBox>}
      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={() => void respond("decline")}
          disabled={pending !== null}
          aria-busy={pending === "decline"}
          className={`min-h-11 flex-1 px-5 text-sm ${secondaryButton}`}
        >
          {pending === "decline" && <DotSpinner inline />}
          {t("account.invite.decline")}
        </button>
        <button
          type="button"
          onClick={() => void respond("accept")}
          disabled={pending !== null}
          aria-busy={pending === "accept"}
          className={`min-h-11 flex-1 px-5 text-sm ${primaryButton}`}
        >
          {pending === "accept" && <DotSpinner inline />}
          {t(pending === "accept" ? "account.invite.joining" : "account.invite.accept")}
        </button>
      </div>
    </AccountShell>
  );
}
