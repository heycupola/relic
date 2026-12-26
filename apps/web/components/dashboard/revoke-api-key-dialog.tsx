"use client";

import type { Id } from "@repo/backend";
import { api } from "@repo/backend";
import { useMutation } from "convex/react";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { Trans, useI18n } from "@/lib/i18n";
import { dangerButton, secondaryButton } from "@/lib/styles";

interface RevokeApiKeyDialogProps {
  open: boolean;
  onClose: () => void;
  apiKeyId: Id<"apiKey">;
  apiKeyName: string;
}

export function RevokeApiKeyDialog({
  open,
  onClose,
  apiKeyId,
  apiKeyName,
}: RevokeApiKeyDialogProps) {
  const { t } = useI18n();
  const revokeApiKey = useMutation(api.apiKey.revokeApiKey);
  const [isRevoking, setIsRevoking] = useState(false);
  const [error, setError] = useState("");

  const handleClose = () => {
    if (!isRevoking) onClose();
  };

  const handleRevoke = async () => {
    setIsRevoking(true);
    setError("");

    try {
      await revokeApiKey({ apiKeyId });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.apiKeys.revokeError"));
    } finally {
      setIsRevoking(false);
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} closeOnBackdrop={!isRevoking}>
      <div className="space-y-5 p-5">
        <div className="space-y-2">
          <h2 className="text-lg font-medium tracking-tight">
            {t("settings.apiKeys.revokeTitle")}
          </h2>
          <p className="text-sm leading-relaxed wrap-anywhere text-foreground/70">
            <Trans
              id="settings.apiKeys.revokeDescription"
              values={{ name: <bdi className="font-medium text-foreground">{apiKeyName}</bdi> }}
            />
          </p>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex gap-3">
          <button
            type="button"
            onClick={handleClose}
            disabled={isRevoking}
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={handleRevoke}
            disabled={isRevoking}
            aria-busy={isRevoking}
            className={`flex-1 min-h-11 px-5 text-sm ${dangerButton}`}
          >
            {isRevoking && <DotSpinner inline />}
            {isRevoking ? t("settings.credentials.revoking") : t("settings.credentials.revoke")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
