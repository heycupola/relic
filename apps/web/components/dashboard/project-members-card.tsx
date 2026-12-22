"use client";

import { Users } from "lucide-react";
import { formatDate } from "@/lib/format";
import { CopyButton, DashboardCard, EmptyState, StatusLabel } from "./primitives";

export interface ProjectMember {
  id: string;
  userId: string;
  role: "owner" | "collaborator";
  email: string | null;
  name: string | null;
  sharedAt: number;
  sharedBy: string | null;
  sharedByEmail: string | null;
}

export function ProjectMembersCard({
  members,
  canManage,
}: {
  members: ProjectMember[];
  canManage: boolean;
}) {
  const collaborators = members.filter((member) => member.role === "collaborator");

  return (
    <DashboardCard
      title="Members"
      description="People with access to this project. Emails and roles only, never keys."
      action={
        <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-muted-foreground">
          <Users className="size-3.5" aria-hidden="true" />
          {members.length}
        </span>
      }
      bodyClassName="p-0 sm:p-0"
      footer={
        collaborators.length === 0
          ? "No collaborators yet. Share this project from the CLI or TUI."
          : canManage
            ? "Collaborators have read-only access. Manage shares from the CLI or TUI."
            : "You have read-only access to this project."
      }
    >
      {members.length === 0 ? (
        <div className="p-5 sm:p-6">
          <EmptyState icon={Users} title="No members">
            Membership metadata will appear here.
          </EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {members.map((member) => {
            const displayName = member.name?.trim();
            const email = member.email ?? "Unknown email";
            return (
              <li key={member.id} className="flex items-start gap-3 px-5 py-3 sm:px-6">
                <span
                  className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/20 font-mono text-xs uppercase text-foreground/70"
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
                      status={member.role}
                      toneName={member.role === "owner" ? "success" : "info"}
                    />
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="truncate font-mono">{email}</span>
                    <CopyButton
                      value={member.userId}
                      label={`Copy ${email} user ID`}
                      className="p-0.5"
                    />
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {member.role === "owner"
                      ? `Created project ${formatDate(member.sharedAt)}`
                      : `Added ${formatDate(member.sharedAt)}${
                          member.sharedByEmail ? ` by ${member.sharedByEmail}` : ""
                        }`}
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
