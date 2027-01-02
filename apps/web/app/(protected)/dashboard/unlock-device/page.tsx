"use client";

import { api } from "@repo/backend";
import { useQuery } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DeviceApproval } from "@/components/dashboard/device-approval";
import { PageHeader } from "@/components/dashboard/page-header";
import { DotField } from "@/components/dots";
import { ContentArt } from "@/components/hero-art/content-art";
import { useUnlockMethods } from "@/hooks/useUnlockMethods";
import { authClient } from "@/lib/auth";
import { takeDeviceCode } from "@/lib/device-code-link";
import { useI18n } from "@/lib/i18n";
import { trackWebEvent } from "@/lib/posthog";
import type { VaultUserKeys } from "@/lib/vault-types";

function ApprovalSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("unlockDevice.loading")}</span>
      <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
        <div className="h-8 w-72 max-w-full bg-muted" />
        <div className="space-y-3">
          <div className="h-3 w-full bg-muted" />
          <div className="h-3 w-3/4 bg-muted" />
        </div>
        <div className="h-32 w-full bg-muted/70" />
        <div className="h-11 w-full bg-muted/70 sm:w-52" />
      </div>
    </div>
  );
}

/** Opened by `relic unlock --device`, with the code of the request in the fragment. */
export default function UnlockDevicePage() {
  const { t } = useI18n();
  const { data: session } = authClient.useSession();
  const enabled = session?.user ? {} : "skip";
  const user = useQuery(api.user.getCurrentUser, enabled);
  const requests = useQuery(api.deviceLink.listPending, enabled);
  /** `id` starts the page over when another link is opened in this tab. */
  const [link, setLink] = useState<{ id: number; code: string | null } | null>(null);

  useEffect(() => {
    trackWebEvent("web_page_viewed", { page: "unlock_device" });
  }, []);

  const readLink = useCallback(() => {
    const code = takeDeviceCode();
    // React runs effects twice in development, and the second read finds nothing.
    setLink((current) =>
      code || !current ? { id: (current?.id ?? 0) + 1, code: code ?? null } : current,
    );
  }, []);

  useEffect(() => {
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, [readLink]);

  const keys = useMemo<VaultUserKeys | null>(
    () =>
      user?.publicKey && user.encryptedPrivateKey && user.salt
        ? {
            publicKey: user.publicKey,
            encryptedPrivateKey: user.encryptedPrivateKey,
            salt: user.salt,
          }
        : null,
    [user?.publicKey, user?.encryptedPrivateKey, user?.salt],
  );
  const methods = useUnlockMethods(user && { id: user.id, keys });

  return (
    <div className="site-enter site-sheet flex-1">
      <PageHeader title={t("unlockDevice.title")} />
      <div
        data-fill
        className="ph-no-capture grid flex-1 bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      >
        <div className="w-full max-w-[33rem] px-5 py-10 sm:px-6 lg:py-20 lg:pe-12">
          {user === undefined || requests === undefined || methods.loading || !link ? (
            <ApprovalSkeleton />
          ) : (
            <DeviceApproval
              key={link.id}
              linkCode={link.code}
              keys={keys}
              methods={methods}
              requests={requests}
            />
          )}
        </div>
        <div className="relative grid min-h-[32rem] place-items-center overflow-hidden border-s border-border max-lg:hidden">
          <DotField className="opacity-60" />
          <ContentArt artwork="safe" className="w-[min(26rem,80%)]" />
        </div>
      </div>
    </div>
  );
}
