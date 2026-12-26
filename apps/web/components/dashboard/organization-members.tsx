"use client";

import { LogOut, Mail, Plus, UserMinus } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import {
  errorMessage,
  Field,
  inputClass,
  RoleName,
} from "@/components/dashboard/organization-shared";
import { DashboardCard, StatusLabel, tone } from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { Select } from "@/components/select";
import { useFormat } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  dangerButton,
  primaryButton,
  rowActionButton,
  rowDangerButton,
  secondaryButton,
} from "@/lib/styles";

export type AssignableRole = "member" | "admin";

export interface OrganizationMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  banned: boolean;
}

export interface OrganizationInvitation {
  id: string;
  email: string;
  role: string;
  expiresAt: number;
}

interface MemberActions {
  removeMember(member: OrganizationMember): Promise<void>;
  setMemberRole(member: OrganizationMember, role: AssignableRole): Promise<void>;
  leaveOrganization(): Promise<void>;
  inviteMember(input: { email: string; role: AssignableRole; resend?: boolean }): Promise<void>;
  cancelInvitation(invitationId: string): Promise<void>;
}

export type RunAction = (key: string, action: () => Promise<void>, notice: string) => Promise<void>;

function useRoleOptions() {
  const { t } = useI18n();
  return [
    { value: "member", label: t("org.roleMember") },
    { value: "admin", label: t("org.roleAdmin") },
  ];
}

function InviteDialog({
  onClose,
  onInvite,
}: {
  onClose: () => void;
  onInvite: (input: { email: string; role: AssignableRole }) => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const roleOptions = useRoleOptions();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignableRole>("member");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onInvite({ email: email.trim(), role });
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy} labelledBy={titleId}>
      <form onSubmit={handleSubmit} className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-1">
          <h2 id={titleId} className="text-lg font-medium tracking-tight">
            {t("org.invite")}
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.inviteText")}
          </p>
        </div>
        <Field label={t("org.email")} htmlFor="invite-email">
          <input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            disabled={busy}
            autoComplete="off"
            autoFocus
            className={inputClass}
          />
        </Field>
        <Field label={t("org.role")} htmlFor="invite-role" hint={t("org.roleText")}>
          <Select
            id="invite-role"
            value={role}
            onChange={(value) => setRole(value as AssignableRole)}
            options={roleOptions}
            disabled={busy}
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
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${primaryButton}`}
          >
            {busy && <DotSpinner inline />}
            {t(busy ? "org.sending" : "org.sendInvite")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ConfirmDialog({
  title,
  text,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy} labelledBy={titleId}>
      <div className="max-h-[85dvh] space-y-4 overflow-y-auto p-5">
        <div className="space-y-2">
          <h2 id={titleId} className="text-lg font-medium tracking-tight wrap-anywhere">
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-foreground/70 text-pretty">{text}</p>
        </div>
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
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy}
            aria-busy={busy}
            className={`flex-1 min-h-11 px-5 text-sm ${dangerButton}`}
          >
            {busy && <DotSpinner inline />}
            {busy ? t("settings.passkeys.removing") : confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** Puts the dots over a label that does not change, so the row keeps its width. */
function BusyLabel({ busy, children }: { busy: boolean; children: string }) {
  return (
    <span className="relative grid place-items-center">
      <span className={busy ? "opacity-0" : undefined}>{children}</span>
      {busy && <DotSpinner className="absolute" />}
    </span>
  );
}

export function OrganizationMembersCard({
  organizationName,
  members,
  invitations,
  isAdmin,
  currentUserId,
  actions,
  busyKey,
  runAction,
}: {
  organizationName: string;
  members: OrganizationMember[];
  invitations: OrganizationInvitation[];
  isAdmin: boolean;
  currentUserId: string | undefined;
  actions: MemberActions;
  busyKey: string | null;
  runAction: RunAction;
}) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const roleOptions = useRoleOptions();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removing, setRemoving] = useState<OrganizationMember | null>(null);
  const isLeaving = removing !== null && removing.userId === currentUserId;

  return (
    <DashboardCard
      title={t("team.members")}
      action={
        isAdmin ? (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className={`flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t("org.invite")}
          </button>
        ) : undefined
      }
      bodyClassName="p-0 sm:p-0"
    >
      <ul className="divide-y divide-border">
        {members.map((member) => {
          const isSelf = member.userId === currentUserId;
          const isOwner = member.role.split(",").includes("owner");
          const canChangeRole = isAdmin && !isSelf && !isOwner;
          return (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="truncate text-sm text-foreground">{member.name}</p>
                  {!canChangeRole && <RoleName role={member.role} />}
                  {member.banned && <StatusLabel status={t("org.deactivated")} toneName="danger" />}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">{member.email}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canChangeRole && (
                  <Select
                    aria-label={t("org.roleFor", { email: member.email })}
                    value={member.role === "admin" ? "admin" : "member"}
                    onChange={(role) =>
                      void runAction(
                        `role:${member.id}`,
                        () => actions.setMemberRole(member, role as AssignableRole),
                        t("org.roleChanged", { email: member.email }),
                      )
                    }
                    options={roleOptions}
                    disabled={busyKey !== null}
                    className="w-32"
                  />
                )}
                {isSelf ? (
                  <button
                    type="button"
                    onClick={() => setRemoving(member)}
                    disabled={busyKey !== null}
                    className={rowDangerButton}
                  >
                    <LogOut className="size-3.5" aria-hidden="true" />
                    {t("org.leave")}
                  </button>
                ) : (
                  isAdmin && (
                    <button
                      type="button"
                      onClick={() => setRemoving(member)}
                      disabled={busyKey !== null}
                      className={rowDangerButton}
                    >
                      <UserMinus className="size-3.5" aria-hidden="true" />
                      {t("settings.remove")}
                    </button>
                  )
                )}
              </div>
            </li>
          );
        })}
        {invitations.map((invitation) => (
          <li
            key={invitation.id}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Mail className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <p className="truncate font-mono text-xs text-foreground">{invitation.email}</p>
                <RoleName role={invitation.role} />
                <StatusLabel status={t("org.invitePending")} toneName="warning" />
              </div>
              <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
                {t("org.inviteExpires", { date: formatDate(invitation.expiresAt) })}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void runAction(
                    `resend:${invitation.id}`,
                    () =>
                      actions.inviteMember({
                        email: invitation.email,
                        role: invitation.role === "admin" ? "admin" : "member",
                        resend: true,
                      }),
                    t("org.invited", { email: invitation.email }),
                  )
                }
                disabled={busyKey !== null}
                aria-busy={busyKey === `resend:${invitation.id}`}
                className={rowActionButton}
              >
                <BusyLabel busy={busyKey === `resend:${invitation.id}`}>
                  {t("org.resend")}
                </BusyLabel>
              </button>
              <button
                type="button"
                onClick={() =>
                  void runAction(
                    `cancel:${invitation.id}`,
                    () => actions.cancelInvitation(invitation.id),
                    t("org.inviteCancelled", { email: invitation.email }),
                  )
                }
                disabled={busyKey !== null}
                aria-busy={busyKey === `cancel:${invitation.id}`}
                className={rowDangerButton}
              >
                <BusyLabel busy={busyKey === `cancel:${invitation.id}`}>
                  {t("org.cancelInvite")}
                </BusyLabel>
              </button>
            </div>
          </li>
        ))}
      </ul>

      {inviteOpen && (
        <InviteDialog onClose={() => setInviteOpen(false)} onInvite={actions.inviteMember} />
      )}
      {removing && (
        <ConfirmDialog
          title={
            isLeaving
              ? t("org.leaveTitle", { name: organizationName })
              : t("org.removeTitle", { email: removing.email })
          }
          text={t(isLeaving ? "org.leaveText" : "org.removeText")}
          confirmLabel={t(isLeaving ? "org.leave" : "org.removeMember")}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            isLeaving ? actions.leaveOrganization() : actions.removeMember(removing)
          }
        />
      )}
    </DashboardCard>
  );
}
