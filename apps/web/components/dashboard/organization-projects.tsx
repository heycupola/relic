"use client";

import { FolderKanban, FolderInput } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useId, useState } from "react";
import type { RunAction } from "@/components/dashboard/organization-members";
import { errorMessage, Field } from "@/components/dashboard/organization-shared";
import { DashboardCard, EmptyState, StatusLabel, tone } from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { Select } from "@/components/select";
import { type MessageKey, Trans, useI18n } from "@/lib/i18n";
import { primaryButton, secondaryButton } from "@/lib/styles";

export type OrganizationAccess = "none" | "viewer" | "editor";

export interface OrganizationProjects {
  canAddProjects: boolean;
  isReadOnly: boolean;
  projects: Array<{
    id: string;
    name: string;
    organizationAccess: OrganizationAccess;
    memberCount: number;
    /** Null while an admin waits for someone to give them the project key. */
    role: string | null;
    canManage: boolean;
  }>;
}

const ACCESS: Array<{ value: OrganizationAccess; label: MessageKey }> = [
  { value: "none", label: "org.accessNone" },
  { value: "viewer", label: "org.accessViewer" },
  { value: "editor", label: "org.accessEditor" },
];

function MoveProjectDialog({
  projects,
  onClose,
  onMove,
}: {
  projects: Array<{ id: string; name: string }>;
  onClose: () => void;
  onMove: (projectId: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !projectId) return;
    setBusy(true);
    setError("");
    try {
      await onMove(projectId);
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("org.actionError")));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? () => {} : onClose} closeOnBackdrop={!busy} labelledBy={titleId}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="space-y-1">
          <h2 id={titleId} className="text-lg font-medium tracking-tight">
            {t("org.move")}
          </h2>
          <p className="text-[13px] leading-5 text-muted-foreground text-pretty">
            {t("org.moveText")}
          </p>
        </div>
        <Field label={t("org.project")} htmlFor="move-project">
          <Select
            id="move-project"
            value={projectId}
            onChange={setProjectId}
            options={projects.map((project) => ({ value: project.id, label: project.name }))}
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
            {busy && <DotSpinner shape="lock" inline />}
            {t("org.move")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function OrganizationProjectsCard({
  slug,
  data,
  personalProjects,
  actions,
  busyKey,
  runAction,
}: {
  slug: string;
  data: OrganizationProjects;
  personalProjects: Array<{ id: string; name: string }>;
  actions: {
    moveProject(projectId: string): Promise<void>;
    setProjectAccess(projectId: string, access: OrganizationAccess): Promise<void>;
  };
  busyKey: string | null;
  runAction: RunAction;
}) {
  const { t } = useI18n();
  const [moveOpen, setMoveOpen] = useState(false);
  const accessOptions = ACCESS.map(({ value, label }) => ({ value, label: t(label) }));

  return (
    <DashboardCard
      title={t("dashboard.nav.projects")}
      description={t(data.isReadOnly ? "org.readOnly" : "org.projectsText")}
      action={
        data.canAddProjects && personalProjects.length > 0 ? (
          <button
            type="button"
            onClick={() => setMoveOpen(true)}
            className={`flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${secondaryButton}`}
          >
            <FolderInput className="size-3.5" aria-hidden="true" />
            {t("org.move")}
          </button>
        ) : undefined
      }
      bodyClassName={data.projects.length > 0 ? "p-0 sm:p-0" : undefined}
    >
      {data.projects.length === 0 ? (
        <EmptyState icon={FolderKanban} title={t("dashboard.projects.empty")}>
          <Trans
            id="org.noProjectsText"
            values={{
              command: <code className="font-mono">relic project create api --org {slug}</code>,
            }}
          />
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {data.projects.map((project) => (
            <li
              key={project.id}
              className={`relative flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6 ${project.role ? "transition-colors hover:bg-muted/30" : ""}`}
            >
              <div className="min-w-0">
                {project.role ? (
                  <Link
                    href={`/dashboard/projects/${project.id}`}
                    className="text-sm font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-foreground"
                  >
                    {project.name}
                  </Link>
                ) : (
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {project.name}
                    <StatusLabel status={t("org.waiting")} toneName="warning" />
                  </span>
                )}
                <p className="text-[13px] leading-5 text-muted-foreground">
                  {t("team.memberCount", { count: project.memberCount })}
                </p>
              </div>
              <div className="relative flex items-center gap-2 text-[13px] text-muted-foreground">
                <span aria-hidden="true">{t("org.everyMember")}</span>
                {project.canManage && !data.isReadOnly ? (
                  <Select
                    aria-label={t("org.accessFor", { name: project.name })}
                    value={project.organizationAccess}
                    onChange={(access) =>
                      void runAction(
                        `access:${project.id}`,
                        () => actions.setProjectAccess(project.id, access as OrganizationAccess),
                        t("org.accessChanged", { name: project.name }),
                      )
                    }
                    options={accessOptions}
                    disabled={busyKey !== null}
                    className="w-36"
                  />
                ) : (
                  <span className="text-foreground">
                    {accessOptions.find((item) => item.value === project.organizationAccess)?.label}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {moveOpen && (
        <MoveProjectDialog
          projects={personalProjects}
          onClose={() => setMoveOpen(false)}
          onMove={actions.moveProject}
        />
      )}
    </DashboardCard>
  );
}
