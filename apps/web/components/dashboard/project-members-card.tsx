"use client";

import { Users } from "lucide-react";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { CopyButton, DashboardCard, EmptyState, StatusLabel } from "./primitives";

type ProjectRole = "owner" | "admin" | "editor" | "viewer";

const ROLE_LABELS: Record<ProjectRole, MessageKey> = {
  owner: "team.owner",
  admin: "org.roleAdmin",
  editor: "team.roleEditor",
  viewer: "team.roleViewer",
};

export interface ProjectMember {
  id: string;
  userId: string;
  role: "owner" | "collaborator";
  accessRole: ProjectRole | null;
  email: string | null;
  name: string | null;
  sharedAt: number;
  sharedBy: string | null;
  sharedByEmail: string | null;
}

export function ProjectMembersCard({
  members,
  canManage,
  canEdit,
  hasRoles,
}: {
  members: ProjectMember[];
  canManage: boolean;
  canEdit: boolean;
  /** Only an organization's project has roles; other collaborators are read-only. */
  hasRoles: boolean;
}) {
  const { t } = useI18n();
  const { formatDate } = useFormat();
  const collaborators = members.filter((member) => member.role === "collaborator");

  return (
    <DashboardCard
      title={t("team.members")}
      description={t("team.membersText")}
      action={
        <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-muted-foreground">
          <Users className="size-3.5" aria-hidden="true" />
          {members.length}
        </span>
      }
      bodyClassName="p-0 sm:p-0"
      footer={
        collaborators.length === 0
          ? t("team.noCollaborators")
          : canManage
            ? t(hasRoles ? "team.manageRoles" : "team.manageShares")
            : canEdit
              ? undefined
              : t("team.readOnly")
      }
    >
      {members.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={Users} title={t("team.noMembers")}>
            {t("team.noMembersText")}
          </EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {members.map((member) => {
            const displayName = member.name?.trim();
            const email = member.email ?? t("team.unknownEmail");
            return (
              <li key={member.id} className="flex items-start gap-3 px-5 py-3 sm:px-6">
                <span
                  className="mt-0.5 flex size-7 shrink-0 items-center justify-center border border-border bg-muted/20 font-mono text-xs uppercase text-foreground/70"
                  aria-hidden="true"
                >
                  {(displayName ?? email).slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {displayName && (
                      <span className="truncate text-sm font-medium text-foreground">
                        {displayName}
                      </span>
                    )}
                    <StatusLabel
                      status={t(
                        hasRoles
                          ? ROLE_LABELS[member.accessRole ?? "viewer"]
                          : member.role === "owner"
                            ? "team.owner"
                            : "team.collaborator",
                      )}
                      toneName={member.role === "owner" ? "success" : "info"}
                    />
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                    <span className="truncate font-mono">{email}</span>
                    <CopyButton
                      value={member.userId}
                      label={t("team.copyUserId", { email })}
                      className="p-0.5"
                    />
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground wrap-anywhere">
                    {member.role === "owner"
                      ? t("team.createdOn", { date: formatDate(member.sharedAt) })
                      : member.sharedByEmail
                        ? t("team.addedBy", {
                            date: formatDate(member.sharedAt),
                            email: member.sharedByEmail,
                          })
                        : t("team.addedOn", { date: formatDate(member.sharedAt) })}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardCard>
  );
}
