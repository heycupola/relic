"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { AccountLoading, AccountShell } from "@/components/account-shell";
import { authClient } from "@/lib/auth";
import { holdDeviceCode, UNLOCK_DEVICE_PATH } from "@/lib/device-code-link";
import { useI18n } from "@/lib/i18n";

function SessionLoading() {
  const { t } = useI18n();

  return (
    <AccountShell className="items-center">
      <AccountLoading>{t("account.checkingSession")}</AccountLoading>
    </AccountShell>
  );
}

function ProtectedContent({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: session, isPending } = authClient.useSession();

  useEffect(() => {
    if (isPending) return;
    if (!session?.user) {
      if (pathname === UNLOCK_DEVICE_PATH) holdDeviceCode();
      const params = searchParams.toString();
      const returnUrl = params ? `${pathname}?${params}` : pathname;
      router.replace(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
    }
  }, [session, isPending, router, pathname, searchParams]);

  if (isPending || !session?.user) {
    return <SessionLoading />;
  }

  return <>{children}</>;
}

interface ProtectedLayoutClientProps {
  children: React.ReactNode;
}

export function ProtectedLayoutClient({ children }: ProtectedLayoutClientProps) {
  return (
    <Suspense fallback={<SessionLoading />}>
      <ProtectedContent>{children}</ProtectedContent>
    </Suspense>
  );
}
