"use client";

import Image from "next/image";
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
    <AccountShell className="max-w-sm gap-5 md:grid md:max-w-[50rem] md:grid-cols-2 md:items-center md:gap-12 lg:gap-20">
      <div className="min-w-0 space-y-7 max-md:text-center">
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
      </div>
      <Image
        src="/relic-lock.webp"
        alt=""
        width={900}
        height={1080}
        draggable={false}
        unoptimized
        loading="eager"
        className="order-first mx-auto h-auto w-20 select-none [filter:invert(1)_hue-rotate(180deg)_brightness(0.74)_saturate(1.1)] max-md:[@media(max-height:600px)]:hidden md:order-last md:w-full md:max-w-56 lg:max-w-64 dark:[filter:saturate(0.78)]"
      />
    </AccountShell>
  );
}
