"use client";

import { api, type Id } from "@repo/backend";
import { useMutation } from "convex/react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { dangerButton, rowActionButton, secondaryButton } from "@/lib/styles";
import type { ProjectUsage } from "./use-project-usage";

/** What is recorded, since when, and the switch for everyone who may use it. */
export function RecordingFooter({ usage }: { usage: ProjectUsage }) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const { projectId = "" } = useParams<{ projectId: string }>() ?? {};
  const setRecording = useMutation(api.usage.setUsageRecording);
  const [isOpen, setIsOpen] = useState(false);
  const [deletes, setDeletes] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { enabled, since, canChange, organizationName } = usage.recording;

  const save = async (next: boolean) => {
    setIsSaving(true);
    setFailed(false);
    try {
      await setRecording({
        projectId: projectId as Id<"project">,
        enabled: next,
        deleteRecords: !next && deletes,
      });
      setIsOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setIsSaving(false);
    }
  };
  const error = failed && (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {t("common.error")}
    </p>
  );

  return (
    <footer className="flex flex-col gap-3 bg-background px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="max-w-2xl space-y-1 text-sm leading-relaxed text-pretty text-foreground/65">
        <p>
          {t("usage.recordingInfo")}{" "}
          {enabled
            ? t("usage.recordingSince", { date: formatDate(since) })
            : t("usage.recordingOff")}
        </p>
        {usage.olderClientSeenAt !== null && enabled && <p>{t("usage.gapOlder")}</p>}
        {!isOpen && error}
      </div>
      {canChange && (
        <button
          type="button"
          disabled={isSaving}
          onClick={() => (enabled ? setIsOpen(true) : void save(true))}
          className={`shrink-0 ${rowActionButton}`}
        >
          {enabled ? t("usage.turnOff") : t("usage.turnOn")}
        </button>
      )}
      <Dialog open={isOpen} onClose={() => !isSaving && setIsOpen(false)}>
        <div className="space-y-5 p-5">
          <div className="space-y-2">
            <h2 className="text-lg font-medium tracking-tight">{t("usage.offTitle")}</h2>
            <p className="text-sm leading-relaxed wrap-anywhere text-foreground/70">
              {organizationName === null
                ? t("usage.offPersonal")
                : t("usage.offOrganization", { organization: organizationName })}
            </p>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={deletes}
              onChange={(event) => setDeletes(event.target.checked)}
              className="size-4 shrink-0 accent-foreground"
            />
            {t("usage.offDelete")}
          </label>
          {error}
          <div className="flex gap-3">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setIsOpen(false)}
              className={`min-h-11 flex-1 px-5 text-sm ${secondaryButton}`}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={isSaving}
              aria-busy={isSaving}
              onClick={() => void save(false)}
              className={`min-h-11 flex-1 px-5 text-sm ${dangerButton}`}
            >
              {t("usage.turnOff")}
            </button>
          </div>
        </div>
      </Dialog>
    </footer>
  );
}
