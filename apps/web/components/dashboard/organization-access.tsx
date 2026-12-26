"use client";

import { KeyRound } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { errorMessage, Field, inputClass } from "@/components/dashboard/organization-shared";
import { DashboardCard, StatusLabel, tone } from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { useI18n } from "@/lib/i18n";
import { primaryButton, secondaryButton } from "@/lib/styles";

export interface WaitingProject {
  projectId: string;
  projectName: string;
  members: Array<{ userId: string; email: string; name: string; publicKey: string | null }>;
}

function GrantDialog({
  waiting,
  onClose,
  onGrant,
}: {
  waiting: WaitingProject[];
  onClose: () => void;
  onGrant: (password: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      await onGrant(password);
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy} labelledBy={titleId}>
      <form
        onSubmit={handleSubmit}
        className="ph-no-capture max-h-[85dvh] space-y-4 overflow-y-auto p-5"
      >
        <div className="space-y-1">
          <h2 id={titleId} className="text-lg font-medium tracking-tight">
            {t("org.giveAccess")}
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.giveAccessText")}
          </p>
        </div>
        <ul className="space-y-3 border-y border-border py-3">
          {waiting.map((project) => (
            <li key={project.projectId}>
              <p className="text-sm font-medium">{project.projectName}</p>
              {project.members.map((member) => (
                <p
                  key={member.userId}
                  className="font-mono text-xs leading-5 text-muted-foreground wrap-anywhere"
                >
                  {member.email}
                </p>
              ))}
            </li>
          ))}
        </ul>
        <Field
          label={t("vault.masterPassword")}
          htmlFor="grant-password"
          hint={t("org.giveAccessPassword")}
        >
          <input
            id="grant-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            autoComplete="current-password"
            autoFocus
            className={inputClass}
          />
        </Field>
        {error && (
          <p role="alert" className={`text-sm ${tone.danger}`}>
            {error}
          </p>
        )}
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${secondaryButton}`}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || !password}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {busy && <DotSpinner shape="lock" inline />}
            {t(busy ? "org.givingAccess" : "org.giveAccess")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Members who should have a project but need someone to encrypt its key for them. */
export function OrganizationAccessCard({
  waiting,
  onGrant,
}: {
  waiting: WaitingProject[];
  onGrant: (password: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (waiting.length === 0) return null;

  const ready = waiting
    .map((project) => ({
      ...project,
      members: project.members.filter((member) => member.publicKey !== null),
    }))
    .filter((project) => project.members.length > 0);

  return (
    <DashboardCard
      title={t("org.waiting")}
      description={t("org.waitingText")}
      action={
        ready.length > 0 ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={`flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
          >
            <KeyRound className="size-3.5" aria-hidden="true" />
            {t("org.giveAccess")}
          </button>
        ) : undefined
      }
      bodyClassName="p-0 sm:p-0"
    >
      <ul className="divide-y divide-border">
        {waiting.flatMap((project) =>
          project.members.map((member) => (
            <li
              key={`${project.projectId}:${member.userId}`}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 sm:px-6"
            >
              <div className="min-w-0">
                <p className="truncate text-sm text-foreground">{member.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">{member.email}</p>
              </div>
              <div className="flex items-center gap-3 text-[13px] text-muted-foreground">
                {project.projectName}
                {member.publicKey === null && (
                  <StatusLabel status={t("org.noKeys")} toneName="warning" />
                )}
              </div>
            </li>
          )),
        )}
      </ul>
      {open && <GrantDialog waiting={ready} onClose={() => setOpen(false)} onGrant={onGrant} />}
    </DashboardCard>
  );
}
