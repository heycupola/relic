"use client";

import { api } from "@repo/backend";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Component, type ReactNode, Suspense, useEffect, useState } from "react";
import { AccountHeading, AccountLoading, AccountShell } from "@/components/account-shell";
import { DotSpinner } from "@/components/dot-spinner";
import { StatusBox } from "@/components/status-box";
import { authClient } from "@/lib/auth";
import { Trans, useI18n, type MessageKey } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import { focusRing, primaryButton, secondaryButton } from "@/lib/styles";

type AuthStatus = "loading" | "ready" | "approving" | "denying" | "approved" | "denied" | "error";

const BUSY_OR_FINAL: ReadonlySet<AuthStatus> = new Set([
  "approving",
  "denying",
  "approved",
  "denied",
  "error",
]);

function authorizePath(userCode: string) {
  return `/oauth/authorize?user_code=${encodeURIComponent(userCode)}`;
}

function loginPathFor(userCode: string) {
  return `/login?returnUrl=${encodeURIComponent(authorizePath(userCode))}`;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback: (error: Error, reset: () => void) => ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class ConvexErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return this.props.fallback(this.state.error, this.reset);
    }

    return this.props.children;
  }
}

function LoadingHeading({ switching = false }: { switching?: boolean }) {
  const { t } = useI18n();

  return (
    <div className="space-y-4" aria-busy="true">
      <AccountHeading title={t("account.authorize.title")} />
      <AccountLoading>
        {switching ? t("account.authorize.switching") : t("account.authorize.checking")}
      </AccountLoading>
    </div>
  );
}

function ErrorContent({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();

  return (
    <>
      <AccountHeading title={t("account.authorize.failed")} />
      <StatusBox variant="error">{message}</StatusBox>
      <div className="space-y-4">
        <button
          type="button"
          onClick={onRetry}
          className={`min-h-11 w-full text-sm ${primaryButton}`}
        >
          {t("account.authorize.retry")}
        </button>
        <p className="text-sm leading-relaxed text-pretty text-foreground/65">
          <Trans
            id="account.authorize.expiredHelp"
            values={{
              command: (
                <code dir="ltr" className="font-mono text-ink">
                  relic login
                </code>
              ),
            }}
          />
        </p>
      </div>
    </>
  );
}

const detailRow = "grid gap-1.5 py-3.5 wrap-anywhere sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-4";

function AuthorizeContent() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const userCode = searchParams.get("user_code") || "";
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const { data: session, isPending: sessionPending } = authClient.useSession();

  const [status, setStatus] = useState<AuthStatus>("loading");
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);
  const errorMessage = errorKey ? t(errorKey) : "";

  const shouldQuery =
    userCode && status !== "approved" && status !== "denied" && status !== "error";
  const deviceCodeInfo = useQuery(
    api.deviceAuth.getDeviceCodeInfo,
    shouldQuery ? { user_code: userCode } : "skip",
  );
  const approveDevice = useMutation(api.deviceAuth.approveDeviceCode);
  const denyDevice = useMutation(api.deviceAuth.denyDeviceCode);

  const sessionChecked = !sessionPending;

  useEffect(() => {
    if (BUSY_OR_FINAL.has(status) || isSwitching) return;

    if (!sessionChecked || authLoading) {
      setStatus("loading");
      return;
    }

    if (!userCode) {
      setStatus("error");
      setErrorKey("account.authorize.missingCode");
      return;
    }

    if (!session?.user) {
      router.replace(loginPathFor(userCode));
      return;
    }

    if (deviceCodeInfo === undefined) {
      setStatus("loading");
    } else if (deviceCodeInfo === null) {
      setStatus("error");
      setErrorKey("account.authorize.invalidCode");
    } else if (deviceCodeInfo.status === "approved") {
      setStatus("approved");
    } else if (deviceCodeInfo.status === "denied") {
      setStatus("denied");
    } else if (isAuthenticated) {
      setStatus("ready");
    } else {
      setStatus("loading");
    }
  }, [
    deviceCodeInfo,
    userCode,
    status,
    sessionChecked,
    isAuthenticated,
    authLoading,
    session,
    router,
    isSwitching,
  ]);

  const handleApprove = async () => {
    setStatus("approving");
    setErrorKey(null);
    try {
      await approveDevice({ user_code: userCode });
      trackWebEvent("web_device_approved");
      setStatus("approved");
    } catch (error) {
      setStatus("error");
      setErrorKey(authorizationErrorKey(error, "account.authorize.approveFailed"));
    }
  };

  const handleDeny = async () => {
    setStatus("denying");
    setErrorKey(null);
    try {
      await denyDevice({ user_code: userCode });
      trackWebEvent("web_device_denied");
      setStatus("denied");
    } catch (error) {
      setStatus("error");
      setErrorKey(authorizationErrorKey(error, "account.authorize.denyFailed"));
    }
  };

  const handleRetry = () => {
    setErrorKey(null);
    setStatus("loading");
  };

  const handleSwitchAccount = async () => {
    setIsSwitching(true);
    try {
      await authClient.signOut();
    } catch {
      // Fall through to the login page; it will show whichever session is still active.
    }
    router.replace(loginPathFor(userCode));
  };

  const isBusy = status === "approving" || status === "denying";

  const renderContent = () => {
    if (status === "loading" || isSwitching) {
      return <LoadingHeading switching={isSwitching} />;
    }

    if (status === "error") {
      return <ErrorContent message={errorMessage} onRetry={handleRetry} />;
    }

    if (status === "approved") {
      return (
        <>
          <AccountHeading title={t("account.authorize.granted")} />
          <StatusBox variant="success">{t("account.authorize.grantedDescription")}</StatusBox>
        </>
      );
    }

    if (status === "denied") {
      return (
        <>
          <AccountHeading title={t("account.authorize.denied")} />
          <StatusBox variant="info">{t("account.authorize.deniedDescription")}</StatusBox>
        </>
      );
    }

    return (
      <>
        <AccountHeading
          title={t("account.authorize.title")}
          description={t("account.authorize.description")}
        />

        <dl className="ph-no-capture divide-y divide-border border-y border-border text-sm">
          <div className="py-5">
            <dt className="font-medium">{t("account.authorize.userCode")}</dt>
            <dd>
              <p role="status" className="mt-1 leading-relaxed text-pretty text-foreground/75">
                {t("account.authorize.verifyCode")}
              </p>
              <p className="mt-3 font-mono text-2xl font-medium tracking-[0.08em] wrap-anywhere text-ink sm:text-3xl">
                <bdi dir="ltr">{userCode}</bdi>
              </p>
            </dd>
          </div>

          {session?.user.email && (
            <div className={detailRow}>
              <dt className="text-foreground/65">{t("account.authorize.signedInAs")}</dt>
              <dd className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
                <bdi dir="ltr" className="min-w-0 font-medium wrap-anywhere">
                  {session.user.email}
                </bdi>
                <button
                  type="button"
                  onClick={() => void handleSwitchAccount()}
                  disabled={isBusy}
                  className={`-my-1 py-1 text-start text-foreground/70 underline decoration-foreground/30 underline-offset-4 transition-colors hover:text-foreground hover:decoration-current disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
                >
                  {t("account.authorize.switchAccount")}
                </button>
              </dd>
            </div>
          )}

          {deviceCodeInfo?.clientId && (
            <div className={detailRow}>
              <dt className="text-foreground/65">{t("account.authorize.client")}</dt>
              <dd>
                <bdi dir="ltr">{deviceCodeInfo.clientId}</bdi>
              </dd>
            </div>
          )}

          {deviceCodeInfo?.scope && (
            <div className={detailRow}>
              <dt className="text-foreground/65">{t("account.authorize.permissions")}</dt>
              <dd>
                <bdi dir="ltr">{deviceCodeInfo.scope}</bdi>
              </dd>
            </div>
          )}
        </dl>

        <div className="grid grid-cols-2 gap-3 text-sm wrap-anywhere">
          <button
            type="button"
            onClick={handleApprove}
            disabled={isBusy}
            aria-busy={status === "approving"}
            className={`min-h-11 ${primaryButton}`}
          >
            {status === "approving" && <DotSpinner inline />}
            {status === "approving"
              ? t("account.authorize.approving")
              : t("account.authorize.approve")}
          </button>

          <button
            type="button"
            onClick={handleDeny}
            disabled={isBusy}
            aria-busy={status === "denying"}
            className={`min-h-11 font-medium ${secondaryButton}`}
          >
            {status === "denying" && <DotSpinner inline />}
            {status === "denying" ? t("account.authorize.denying") : t("account.authorize.deny")}
          </button>
        </div>
      </>
    );
  };

  return (
    <>
      <output className="sr-only" aria-live="polite" aria-atomic="true">
        {status === "approved" && t("account.authorize.approvedAnnouncement")}
        {status === "denied" && t("account.authorize.deniedAnnouncement")}
        {status === "error" && errorMessage}
      </output>
      {renderContent()}
    </>
  );
}

const AUTHORIZATION_ERRORS = {
  DEVICE_CODE_NOT_FOUND: "account.authorize.invalidCode",
  DEVICE_CODE_EXPIRED: "account.authorize.expiredCode",
  DEVICE_CODE_ALREADY_USED: "account.authorize.usedCode",
  RATE_LIMIT_EXCEEDED: "account.authorize.rateLimited",
  UNAUTHORIZED: "account.authorize.signInRequired",
} as const;

function authorizationErrorKey(error: unknown, fallback: MessageKey): MessageKey {
  // Convex can serialize a code into the boundary error. Never render the raw diagnostic.
  const code = (error as { data?: { code?: unknown } } | null)?.data?.code;
  for (const [id, key] of Object.entries(AUTHORIZATION_ERRORS)) {
    if (code === id || (error instanceof Error && error.message.includes(id))) return key;
  }
  return fallback;
}

export default function AuthorizePage() {
  const { t } = useI18n();

  return (
    <AccountShell>
      <Suspense fallback={<LoadingHeading />}>
        <ConvexErrorBoundary
          fallback={(error, reset) => (
            <ErrorContent
              message={t(authorizationErrorKey(error, "account.authorize.invalidCode"))}
              onRetry={reset}
            />
          )}
        >
          <AuthorizeContent />
        </ConvexErrorBoundary>
      </Suspense>
    </AccountShell>
  );
}
