"use client";

import Link from "next/link";
import { Trans, useI18n } from "@/lib/i18n";
import { focusRing } from "@/lib/styles";

const legalLink = `inline-block max-w-full wrap-anywhere text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-current ${focusRing}`;

export function AuthFooter() {
  const { t } = useI18n();

  return (
    <p className="text-sm leading-relaxed text-balance text-foreground/65">
      <Trans
        id="account.login.agreement"
        values={{
          terms: (
            <Link href="/terms-of-service" className={legalLink}>
              {t("account.login.terms")}
            </Link>
          ),
          privacy: (
            <Link href="/privacy-policy" className={legalLink}>
              {t("account.login.privacy")}
            </Link>
          ),
        }}
      />
    </p>
  );
}
