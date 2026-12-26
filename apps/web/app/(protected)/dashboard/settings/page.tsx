"use client";

import { api } from "@repo/backend";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellOff,
  ExternalLink,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { BillingIntervalPicker } from "@/components/billing-interval";
import { PageHeader } from "@/components/dashboard/page-header";
import { PasskeysCard } from "@/components/dashboard/passkeys-card";
import { useBillingPortal } from "@/components/dashboard/plan-card";
import {
  CopyButton,
  isMemberPlan,
  SettingsSection,
  dashboardInput,
  tone,
  usePlanLabel,
} from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { useProCheckout } from "@/hooks/useProCheckout";
import { useProOffer } from "@/hooks/useProOffer";
import { authClient } from "@/lib/auth";
import { useFormat } from "@/lib/format";
import { Trans, useI18n } from "@/lib/i18n";
import { useLocalizedPlans } from "@/lib/i18n/plans";
import { SITE_DOCS_URL } from "@/lib/site";
import { trackWebEvent } from "@/lib/posthog";
import { dangerButton, focusRing, primaryButton, secondaryButton } from "@/lib/styles";

const settingWithAction =
  "flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6";
const settingButton =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 px-4 py-2 text-sm";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-4">
      <dt className="text-[13px] text-muted-foreground sm:text-sm">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-foreground">{children}</dd>
    </div>
  );
}

function SettingsSkeleton() {
  const { t } = useI18n();
  const sections = [
    "settings.account.title",
    "settings.passkeys.title",
    "settings.plan.title",
    "settings.encryption.title",
    "settings.digest.title",
    "settings.delete.title",
  ] as const;
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("settings.loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-px">
        {sections.map((title) => (
          <SettingsSection key={title} title={t(title)}>
            <div className="space-y-5 py-1.5 motion-safe:animate-pulse">
              <div className="h-3 w-1/2 bg-muted" />
              <div className="h-3 w-3/4 bg-muted" />
              {title === "settings.account.title" && (
                <>
                  <div className="h-3 w-1/3 bg-muted" />
                  <div className="h-3 w-2/3 bg-muted" />
                </>
              )}
            </div>
          </SettingsSection>
        ))}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { t } = useI18n();
  const { formatDate } = useFormat();

  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "settings" });
  }, []);

  const { data: session } = authClient.useSession();
  const userData = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");
  const billing = useQuery(api.billing.getBillingOverview, session?.user ? {} : "skip");
  const current = useLocalizedPlans(billing?.isPro ? billing : undefined);
  const offer = useProOffer();
  const deleteAccountAction = useAction(api.user.deleteAccount);
  const portal = useBillingPortal();
  const checkout = useProCheckout();
  const digestPreference = useQuery(
    api.rotation.getRotationDigestPreference,
    session?.user ? {} : "skip",
  );
  const setDigestPreference = useMutation(api.rotation.setRotationDigestPreference);
  const [isSavingDigest, setIsSavingDigest] = useState(false);
  const [digestError, setDigestError] = useState(false);

  const handleToggleDigest = useCallback(async () => {
    if (!digestPreference) return;
    const enabled = !digestPreference.enabled;
    setIsSavingDigest(true);
    setDigestError(false);
    try {
      await setDigestPreference({ enabled });
      trackWebEvent("web_rotation_digest_toggled", { enabled });
    } catch (error) {
      console.error("Failed to update rotation digest:", error);
      setDigestError(true);
    } finally {
      setIsSavingDigest(false);
    }
  }, [digestPreference, setDigestPreference]);

  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);

  const email = userData?.email || "";
  const planLabel = usePlanLabel(userData?.hasPro ?? false, userData?.planName);
  const passkeys = authClient.useListPasskeys();
  const isLoading =
    userData === undefined ||
    billing === undefined ||
    digestPreference === undefined ||
    passkeys.isPending;

  const handleDeleteAccount = useCallback(async () => {
    if (deleteConfirmEmail !== email) return;
    setIsDeleting(true);
    setDeleteError(false);
    try {
      await deleteAccountAction({});
      window.location.assign("/");
    } catch (error) {
      console.error("Failed to delete account:", error);
      setDeleteError(true);
      setIsDeleting(false);
    }
  }, [deleteConfirmEmail, email, deleteAccountAction]);

  const openDeleteDialog = () => {
    setShowDeleteDialog(true);
    setDeleteConfirmEmail("");
    setDeleteError(false);
  };

  const closeDeleteDialog = () => {
    setShowDeleteDialog(false);
    setDeleteConfirmEmail("");
    setDeleteError(false);
  };

  const hasKeys = !!userData?.publicKey;
  const keysDate = userData?.keysUpdatedAt ?? userData?.createdAt;
  const command = (
    <code dir="ltr" className="font-mono text-foreground">
      relic
    </code>
  );

  return (
    <div className="site-enter site-sheet">
      <PageHeader title={t("settings.title")} />

      <div className="flex flex-col gap-px">
        {isLoading ? (
          <SettingsSkeleton />
        ) : (
          <>
            <SettingsSection title={t("settings.account.title")}>
              <dl className="space-y-3">
                <Field label={t("settings.name")}>
                  <bdi>{userData.name || "—"}</bdi>
                </Field>
                <Field label={t("settings.account.email")}>
                  <span dir="ltr">{email}</span>
                </Field>
                <Field label={t("settings.account.memberSince")}>
                  {formatDate(userData.createdAt)}
                </Field>
                <Field label={t("settings.account.userId")}>
                  <span className="-my-1 flex items-center gap-1">
                    <code dir="ltr" className="min-w-0 font-mono text-[13px] text-foreground/80">
                      {userData.id}
                    </code>
                    <CopyButton value={userData.id} label={t("settings.account.copyUserId")} />
                  </span>
                </Field>
              </dl>
            </SettingsSection>

            <PasskeysCard key={userData.id} userId={userData.id} />

            <SettingsSection title={t("settings.plan.title")}>
              <div className={settingWithAction}>
                <div className="space-y-2 text-pretty">
                  <p className="font-medium text-foreground">{planLabel}</p>
                  <p>
                    {userData.hasPro
                      ? t("settings.plan.proDescription", { price: current.proPriceLabel })
                      : isMemberPlan(userData.planName)
                        ? t("settings.plan.memberDescription", { plan: userData.planName })
                        : t("settings.plan.freeDescription")}
                  </p>
                  <p className="text-[13px] tabular-nums text-muted-foreground">
                    {t("settings.plan.addOns", {
                      items: (userData.hasPro ? current : offer).addOns.join(" · "),
                    })}
                  </p>
                  {!userData.hasPro && (
                    <>
                      <BillingIntervalPicker offer={offer} />
                      {offer.yearlyNote && <p>{offer.yearlyNote}</p>}
                      {offer.note && <p>{offer.note}</p>}
                    </>
                  )}
                </div>
                {userData.hasPro ? (
                  <button
                    type="button"
                    onClick={() => void portal.open()}
                    disabled={portal.isPending}
                    aria-busy={portal.isPending}
                    className={`${settingButton} ${secondaryButton}`}
                  >
                    {portal.isPending ? t("settings.plan.opening") : t("settings.plan.openPortal")}
                    {portal.isPending ? (
                      <DotSpinner shape="atom" className="size-4" />
                    ) : (
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void checkout.startCheckout(offer.interval)}
                    disabled={checkout.isPending}
                    aria-busy={checkout.isPending}
                    className={`${settingButton} tabular-nums ${primaryButton}`}
                  >
                    {checkout.isPending ? t("settings.checkout.redirecting") : offer.action}
                    {checkout.isPending ? (
                      <DotSpinner shape="atom" />
                    ) : (
                      <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
              {(portal.error || checkout.error) && (
                <p role="alert" className={`wrap-anywhere ${tone.danger}`}>
                  {portal.error ?? checkout.error}
                </p>
              )}
            </SettingsSection>

            <SettingsSection title={t("settings.encryption.title")}>
              <div className="space-y-1.5">
                <p className="flex items-center gap-2 font-medium text-foreground">
                  {hasKeys ? (
                    <ShieldCheck className={`size-4 shrink-0 ${tone.success}`} aria-hidden="true" />
                  ) : (
                    <KeyRound className={`size-4 shrink-0 ${tone.warning}`} aria-hidden="true" />
                  )}
                  {hasKeys ? t("settings.encryption.ready") : t("settings.encryption.notReady")}
                </p>
                <p className="text-pretty">
                  {hasKeys
                    ? keysDate
                      ? t("settings.encryption.updated", { date: formatDate(keysDate) })
                      : t("settings.encryption.protected")
                    : t("settings.encryption.setup")}
                </p>
              </div>
              <p className="text-pretty">
                {hasKeys ? (
                  <Trans
                    id="settings.encryption.changePassword"
                    values={{
                      command,
                      key: (
                        <kbd
                          dir="ltr"
                          className="border border-border bg-muted/40 px-1.5 py-px font-mono text-xs text-foreground"
                        >
                          p
                        </kbd>
                      ),
                    }}
                  />
                ) : (
                  <Trans
                    id="settings.encryption.choosePassword"
                    values={{
                      command,
                      install: (
                        <a
                          href={SITE_DOCS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 text-ink underline-offset-4 hover:underline ${focusRing}`}
                        >
                          {t("settings.encryption.install")}
                          <ExternalLink className="size-3" aria-hidden="true" />
                          <span className="sr-only"> {t("settings.newTab")}</span>
                        </a>
                      ),
                    }}
                  />
                )}
              </p>
            </SettingsSection>

            <SettingsSection title={t("settings.digest.title")}>
              <div className={settingWithAction}>
                <p className="text-pretty">{t("settings.digest.description")}</p>
                <button
                  type="button"
                  onClick={() => void handleToggleDigest()}
                  disabled={isSavingDigest}
                  aria-pressed={digestPreference.enabled}
                  aria-busy={isSavingDigest}
                  className={`${settingButton} ${secondaryButton}`}
                >
                  {isSavingDigest ? (
                    <DotSpinner className="size-4" />
                  ) : digestPreference.enabled ? (
                    <BellOff className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Bell className="size-3.5" aria-hidden="true" />
                  )}
                  {isSavingDigest
                    ? t("settings.saving")
                    : digestPreference.enabled
                      ? t("settings.digest.disable")
                      : t("settings.digest.enable")}
                </button>
              </div>
              {digestError && (
                <p role="alert" className={tone.danger}>
                  {t("settings.digest.error")}
                </p>
              )}
            </SettingsSection>

            <SettingsSection title={t("settings.delete.title")} id="danger-zone-heading">
              <div className={settingWithAction}>
                <p className="text-pretty">{t("settings.delete.description")}</p>
                <button
                  type="button"
                  onClick={openDeleteDialog}
                  className={`${settingButton} border border-red-600/40 transition-colors hover:border-red-600/60 hover:bg-red-500/10 ${tone.danger} ${focusRing}`}
                >
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  {t("settings.delete.title")}
                </button>
              </div>
            </SettingsSection>
          </>
        )}
      </div>

      <Dialog open={showDeleteDialog} onClose={closeDeleteDialog} closeOnBackdrop={!isDeleting}>
        <div className="space-y-5 p-5">
          <div className="space-y-2">
            <h2 className="text-lg font-medium tracking-tight">{t("settings.delete.title")}</h2>
            <p className="text-sm leading-relaxed text-foreground/70">
              {t("settings.delete.warning")}
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="delete-confirm-email"
              className="block text-sm wrap-anywhere text-foreground/70"
            >
              <Trans
                id="settings.delete.confirmEmail"
                values={{
                  email: (
                    <span dir="ltr" className="font-mono font-medium text-foreground">
                      {email}
                    </span>
                  ),
                }}
              />
            </label>
            <input
              id="delete-confirm-email"
              type="email"
              dir="ltr"
              value={deleteConfirmEmail}
              onChange={(e) => setDeleteConfirmEmail(e.target.value)}
              placeholder={email}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={deleteConfirmEmail.length > 0 && deleteConfirmEmail !== email}
              className={dashboardInput}
            />
          </div>

          {deleteError && (
            <p role="alert" className={`text-sm ${tone.danger}`}>
              {t("settings.delete.error")}
            </p>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={closeDeleteDialog}
              disabled={isDeleting}
              className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleDeleteAccount}
              disabled={deleteConfirmEmail !== email || isDeleting}
              aria-busy={isDeleting}
              className={`flex-1 min-h-11 px-5 text-sm ${dangerButton}`}
            >
              {isDeleting && <DotSpinner inline />}
              {isDeleting ? t("settings.delete.deleting") : t("settings.delete.confirm")}
            </button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
