"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { AccountHeading, AccountLoading, AccountShell } from "@/components/account-shell";
import { AuthFooter } from "@/components/auth-footer";
import { authClient } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { getSafeReturnPath } from "@/lib/url";

function LayoutContent({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnUrl = searchParams.get("returnUrl");

  useEffect(() => {
    authClient
      .getSession()
      .then((session) => {
        if (session?.data?.user.id) {
          router.replace(getSafeReturnPath(returnUrl) ?? "/dashboard");
        }
      })
      .catch(() => {
        // Stay on the login page; signing in again will establish a session.
      });
  }, [router, returnUrl]);

  return <>{children}</>;
}

interface LoginLayoutClientProps {
  children: React.ReactNode;
}

export function LoginLayoutClient({ children }: LoginLayoutClientProps) {
  const { t } = useI18n();

  return (
    <AccountShell className="max-w-sm">
      <AccountHeading title={t("account.login.title")} />
      <Suspense
        fallback={
          <div className="flex min-h-40 items-center" aria-busy="true">
            <AccountLoading>{t("account.login.loading")}</AccountLoading>
          </div>
        }
      >
        <LayoutContent>{children}</LayoutContent>
      </Suspense>
      <AuthFooter />
    </AccountShell>
  );
}
