"use client";

import { useEffect } from "react";
import { AccountHeading, AccountLink, AccountShell } from "@/components/account-shell";
import { StatusBox } from "@/components/status-box";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";

export default function SubscriptionCancelPage() {
  const { t } = useI18n();

  useEffect(() => {
    trackWebEvent("web_subscription_cancelled");
  }, []);

  return (
    <AccountShell>
      <AccountHeading title={t("account.subscription.cancelled.title")} />
      <StatusBox variant="info">{t("account.subscription.cancelled.description")}</StatusBox>
      <AccountLink href="/dashboard">{t("account.goToDashboard")}</AccountLink>
    </AccountShell>
  );
}
