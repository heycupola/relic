"use client";

import { Users } from "lucide-react";
import { useFormat } from "@/lib/format";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { CopyButton, DashboardCard, EmptyState } from "./primitives";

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
      action={<span className="text-sm tabular-nums text-muted-foreground">{members.length}</span>}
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
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {displayName && (
                      <span className="truncate text-sm font-medium text-foreground">
                        {displayName}
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {t(
                        hasRoles
                          ? ROLE_LABELS[member.accessRole ?? "viewer"]
                          : member.role === "owner"
                            ? "team.owner"
                            : "team.collaborator",
                      )}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs leading-5 text-muted-foreground">{email}</p>
                  <p className="text-xs leading-5 text-muted-foreground wrap-anywhere">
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
                <CopyButton
                  value={member.userId}
                  label={t("team.copyUserId", { email })}
                  className="-me-3.5 -mt-2"
                />
              </li>
            );
          })}
        </ul>
      )}
    </DashboardCard>
  );
}
