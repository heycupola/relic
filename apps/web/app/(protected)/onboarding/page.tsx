"use client";

import { api } from "@repo/backend";
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountHeading, AccountLoading, AccountShell } from "@/components/account-shell";
import { InstallSection } from "@/components/install-section";
import { StatusBox } from "@/components/status-box";
import { authClient } from "@/lib/auth";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";

type Source =
  | "google_search"
  | "github"
  | "reddit"
  | "x"
  | "youtube"
  | "discord"
  | "friend"
  | "blog_post"
  | "other";

type TeamSize = "1" | "2-5" | "6-20" | "21-50" | "50+";

const SOURCE_OPTIONS: { value: Source; label: MessageKey }[] = [
  { value: "google_search", label: "account.onboarding.source.google" },
  { value: "github", label: "account.onboarding.source.github" },
  { value: "reddit", label: "account.onboarding.source.reddit" },
  { value: "x", label: "account.onboarding.source.x" },
  { value: "youtube", label: "account.onboarding.source.youtube" },
  { value: "discord", label: "account.onboarding.source.discord" },
  { value: "friend", label: "account.onboarding.source.friend" },
  { value: "blog_post", label: "account.onboarding.source.blog" },
  { value: "other", label: "account.onboarding.source.other" },
];

const TOTAL_STEPS = 3;

const choiceButton = `min-h-12 rounded-[0.625rem] border border-input bg-card px-2 py-2.5 text-sm font-medium wrap-anywhere transition-colors hover:border-foreground/40 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background max-sm:last:col-span-2 ${focusRing}`;
const mainAction = `min-h-11 flex-1 px-3 text-sm wrap-anywhere ${primaryButton}`;
const secondaryAction = `min-h-11 px-3 text-sm font-medium wrap-anywhere sm:px-5 ${secondaryButton}`;

function StepBar({ currentStep }: { currentStep: number }) {
  const { t, locale } = useI18n();
  const progress = (currentStep / TOTAL_STEPS) * 100;
  const label = t("account.onboarding.step", {
    current: currentStep.toLocaleString(locale),
    total: TOTAL_STEPS.toLocaleString(locale),
  });

  return (
    <div
      className="flex items-center gap-4 text-ink"
      role="progressbar"
      aria-valuenow={currentStep}
      aria-valuemin={1}
      aria-valuemax={TOTAL_STEPS}
      aria-label={label}
    >
      <span className="text-xs font-medium">{label}</span>
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-border">
        <div
          className="h-full rounded-full bg-current motion-safe:transition-[width] motion-safe:duration-300"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const userData = useQuery(api.user.getCurrentUser, session?.user ? {} : "skip");
  const completeOnboardingMutation = useMutation(api.user.completeOnboarding);

  const [currentStep, setCurrentStep] = useState(1);
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [sourceOther, setSourceOther] = useState("");
  const [selectedTeamSize, setSelectedTeamSize] = useState<TeamSize | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);

  useEffect(() => {
    if (userData === undefined) return;
    if (userData.hasCompletedOnboarding !== false) {
      router.replace("/dashboard");
    }
  }, [userData, router]);

  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "onboarding" });
  }, []);

  const handleNext = () => {
    if (currentStep < TOTAL_STEPS) {
      trackWebEvent("web_onboarding_step_completed", { step: currentStep });
      setCurrentStep(currentStep + 1);
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    }
  };

  const handleComplete = async () => {
    setIsSubmitting(true);
    setSubmitFailed(false);
    try {
      await completeOnboardingMutation({
        source: selectedSource ?? undefined,
        sourceOther: selectedSource === "other" ? sourceOther || undefined : undefined,
        teamSize: selectedTeamSize ?? undefined,
      });
      trackWebEvent("web_onboarding_completed", {
        source: selectedSource,
        teamSize: selectedTeamSize,
      });
      router.replace("/dashboard");
    } catch (error) {
      console.error("Failed to complete onboarding:", error);
      setSubmitFailed(true);
      setIsSubmitting(false);
    }
  };

  if (userData?.hasCompletedOnboarding !== false) {
    return (
      <AccountShell className="items-center">
        <AccountLoading>{t("account.onboarding.loading")}</AccountLoading>
      </AccountShell>
    );
  }

  const { format } = new Intl.NumberFormat(locale);
  const teamSizeOptions: { value: TeamSize; label: string }[] = [
    { value: "1", label: t("account.onboarding.team.solo") },
    { value: "2-5", label: `${format(2)}–${format(5)}` },
    { value: "6-20", label: `${format(6)}–${format(20)}` },
    { value: "21-50", label: `${format(21)}–${format(50)}` },
    { value: "50+", label: `${format(50)}+` },
  ];

  return (
    <AccountShell className="max-w-lg gap-6">
      <StepBar currentStep={currentStep} />

      {currentStep === 1 && (
        <>
          <AccountHeading
            id="onboarding-source-heading"
            title={t("account.onboarding.source.title")}
            description={t("account.onboarding.source.description")}
          />
          <div className="space-y-3">
            <div
              role="group"
              aria-labelledby="onboarding-source-heading"
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
            >
              {SOURCE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setSelectedSource(option.value)}
                  aria-pressed={selectedSource === option.value}
                  className={choiceButton}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
            {selectedSource === "other" && (
              <input
                type="text"
                dir="auto"
                value={sourceOther}
                onChange={(e) => setSourceOther(e.target.value)}
                placeholder={t("account.onboarding.source.placeholder")}
                aria-label={t("account.onboarding.source.details")}
                className={`w-full rounded-[0.625rem] border border-input bg-card px-4 py-3 text-base transition-colors placeholder:text-foreground/60 focus:border-foreground sm:text-sm ${focusRing}`}
              />
            )}
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleNext}
              disabled={!selectedSource}
              className={mainAction}
            >
              {t("common.continue")}
            </button>
            <button type="button" onClick={handleNext} className={secondaryAction}>
              {t("common.skip")}
            </button>
          </div>
        </>
      )}

      {currentStep === 2 && (
        <>
          <AccountHeading
            id="onboarding-team-heading"
            title={t("account.onboarding.team.title")}
            description={t("account.onboarding.team.description")}
          />
          <div
            role="group"
            aria-labelledby="onboarding-team-heading"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-5"
          >
            {teamSizeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                dir={option.value === "1" ? undefined : "ltr"}
                onClick={() => setSelectedTeamSize(option.value)}
                aria-pressed={selectedTeamSize === option.value}
                className={choiceButton}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={handleBack} className={secondaryAction}>
              {t("common.back")}
            </button>
            <button
              type="button"
              onClick={handleNext}
              disabled={!selectedTeamSize}
              className={mainAction}
            >
              {t("common.continue")}
            </button>
            <button type="button" onClick={handleNext} className={secondaryAction}>
              {t("common.skip")}
            </button>
          </div>
        </>
      )}

      {currentStep === 3 && (
        <>
          <AccountHeading
            title={t("common.install")}
            description={t("account.onboarding.installDescription")}
          />
          <InstallSection />
          <div className="flex gap-3">
            <button type="button" onClick={handleBack} className={secondaryAction}>
              {t("common.back")}
            </button>
            <button
              type="button"
              onClick={handleComplete}
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className={mainAction}
            >
              {isSubmitting ? t("account.onboarding.completing") : t("account.goToDashboard")}
            </button>
          </div>
          {submitFailed && (
            <StatusBox variant="error">{t("account.onboarding.saveFailed")}</StatusBox>
          )}
        </>
      )}
    </AccountShell>
  );
}
