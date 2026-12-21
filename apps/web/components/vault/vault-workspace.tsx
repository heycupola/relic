"use client";

import { ArrowLeft, FolderKanban, KeyRound, Lock, Plus, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  CardSkeleton,
  DashboardCard,
  EmptyState,
  SegmentedTabs,
  StatusLabel,
} from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { VAULT_IDLE_TIMEOUT_MS, useVaultSession, vaultIdleLabel } from "@/hooks/useVaultSession";
import { pluralize } from "@/lib/format";
import { vaultErrorMessage } from "@/lib/vault-errors";
import {
  dangerButton,
  focusRing,
  primaryButton,
  rowActionButton,
  secondaryButton,
} from "@/lib/styles";
import type {
  VaultCreateSecretInput,
  VaultEnvironment,
  VaultEnvironmentData,
  VaultProject,
  VaultSecret,
  VaultUpdateSecretInput,
  VaultUserKeys,
} from "@/lib/vault-types";
import { MasterPasswordSetup } from "./master-password-setup";
import { SecretDialog } from "./secret-dialog";
import { SecretList } from "./secret-list";
import { UnlockCard } from "./unlock-card";

type SecretDialogState = { mode: "create" } | { mode: "edit"; secret: VaultSecret } | null;

interface VaultWorkspaceProps {
  project: VaultProject;
  userKeys: VaultUserKeys | null;
  environments: VaultEnvironment[];
  activeEnvironmentId: string | null;
  onSelectEnvironment: (environmentId: string) => void;
  environmentData: VaultEnvironmentData | undefined;
  isLoadingEnvironment: boolean;
  canEdit: boolean;
  idleTimeoutMs?: number;
  backHref?: string;
  onCreateSecret: (input: VaultCreateSecretInput) => Promise<void>;
  onUpdateSecret: (input: VaultUpdateSecretInput) => Promise<void>;
  onDeleteSecret: (input: { secretId: string }) => Promise<void>;
  onCreateEnvironment?: (name: string) => Promise<void>;
  onCreateKeys: (password: string) => Promise<VaultUserKeys>;
}

function NewEnvironmentDialog({
  open,
  busy,
  error,
  onClose,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const titleId = useId();
  const inputId = useId();
  const [name, setName] = useState("");
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    if (!open) {
      setName("");
      setLocalError("");
    }
  }, [open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setLocalError("Environment name is required.");
      return;
    }
    setLocalError("");
    await onCreate(trimmed);
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      closeOnBackdrop={!busy}
      labelledBy={titleId}
    >
      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="space-y-4 p-5">
          <div className="space-y-1.5">
            <h2 id={titleId} className="text-base font-semibold text-foreground">
              New environment
            </h2>
            <p className="text-sm text-foreground/70">
              Environments keep separate sets of secrets, like development and production.
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="block text-sm text-foreground/70">
              Name
            </label>
            <input
              id={inputId}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="production"
              autoComplete="off"
              autoFocus
              disabled={busy}
              className="w-full border border-border bg-background p-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/50 focus:border-foreground focus:outline-none disabled:opacity-50"
            />
          </div>
          {(localError || error) && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {localError || error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className={`flex-1 px-4 py-2 text-sm ${secondaryButton}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || name.trim().length === 0}
              aria-busy={busy}
              className={`flex-1 px-4 py-2 text-sm ${primaryButton}`}
            >
              {busy ? "Creating…" : "Create environment"}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

export function VaultWorkspace({
  project,
  userKeys,
  environments,
  activeEnvironmentId,
  onSelectEnvironment,
  environmentData,
  isLoadingEnvironment,
  canEdit,
  idleTimeoutMs = VAULT_IDLE_TIMEOUT_MS,
  backHref = "/dashboard/projects",
  onCreateSecret,
  onUpdateSecret,
  onDeleteSecret,
  onCreateEnvironment,
  onCreateKeys,
}: VaultWorkspaceProps) {
  const session = useVaultSession({
    encryptedProjectKey: project.encryptedProjectKey,
    keyVersion: project.keyVersion,
    userKeys,
    idleTimeoutMs,
  });

  const deleteTitleId = useId();
  const [dialog, setDialog] = useState<SecretDialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultSecret | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [newEnvironmentOpen, setNewEnvironmentOpen] = useState(false);
  const [newEnvironmentBusy, setNewEnvironmentBusy] = useState(false);
  const [newEnvironmentError, setNewEnvironmentError] = useState("");
  const [query, setQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("all");

  const unlocked = session.unlocked && session.projectKey !== null;
  const projectKey = session.projectKey;
  const keyVersion = session.unlockedKeyVersion ?? project.keyVersion;

  useEffect(() => {
    setQuery("");
    setFolderFilter("all");
  }, [activeEnvironmentId]);

  useEffect(() => {
    if (unlocked) return;
    setDialog(null);
    setDeleteTarget(null);
    setDeleteError("");
    setNewEnvironmentOpen(false);
  }, [unlocked]);

  const envData =
    environmentData && environmentData.environment.id === activeEnvironmentId
      ? environmentData
      : undefined;
  const folders = envData?.folders ?? [];
  const allSecrets = envData?.secrets ?? [];

  useEffect(() => {
    if (
      folderFilter !== "all" &&
      folderFilter !== "root" &&
      !folders.some((folder) => folder.id === folderFilter)
    ) {
      setFolderFilter("all");
    }
  }, [folders, folderFilter]);

  const filteredSecrets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allSecrets
      .filter((secret) => {
        if (folderFilter === "root" && secret.folderId) return false;
        if (folderFilter !== "all" && folderFilter !== "root" && secret.folderId !== folderFilter) {
          return false;
        }
        if (!q) return true;
        const folderName =
          folders.find((folder) => folder.id === secret.folderId)?.name.toLowerCase() ?? "";
        return secret.key.toLowerCase().includes(q) || folderName.includes(q);
      })
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [allSecrets, folders, folderFilter, query]);

  const activeFolderId =
    folderFilter !== "all" && folderFilter !== "root" ? folderFilter : undefined;
  const ownership = project.isOwner
    ? "Owned by you"
    : project.ownerName
      ? `Shared by ${project.ownerName} · read-only`
      : "Shared with you · read-only";
  const description = project.description ? `${project.description} · ${ownership}` : ownership;

  const handleLock = () => {
    setDialog(null);
    setDeleteTarget(null);
    setNewEnvironmentOpen(false);
    session.lock("manual");
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await onDeleteSecret({ secretId: deleteTarget.id });
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(vaultErrorMessage(error, "Couldn't delete this secret. Please try again."));
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleCreateEnvironment = async (name: string) => {
    if (!onCreateEnvironment || newEnvironmentBusy) return;
    setNewEnvironmentBusy(true);
    setNewEnvironmentError("");
    try {
      await onCreateEnvironment(name);
      setNewEnvironmentOpen(false);
    } catch (error) {
      setNewEnvironmentError(
        vaultErrorMessage(error, "Couldn't create this environment. Please try again."),
      );
    } finally {
      setNewEnvironmentBusy(false);
    }
  };

  return (
    <div className="ph-no-capture mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-10 lg:px-12">
      <div className="space-y-3">
        <Link
          href={backHref}
          className={`inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground ${focusRing}`}
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          All projects
        </Link>
        <PageHeader
          eyebrow={`~/dashboard/projects/${project.slug}`}
          title={project.name}
          description={description}
          actions={
            unlocked ? (
              <button
                type="button"
                onClick={handleLock}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${secondaryButton}`}
              >
                <Lock className="size-3.5" aria-hidden="true" />
                Lock vault
              </button>
            ) : undefined
          }
        />
      </div>

      {!userKeys ? (
        <MasterPasswordSetup
          title="Set up your encryption keys"
          description="Create a master password to encrypt secrets and unlock projects in the browser. Your keys are generated on this device and protected by Argon2id."
          onCreate={onCreateKeys}
          onCreated={async (password, keys) => {
            await session.unlock(password, keys);
          }}
        />
      ) : !unlocked || !projectKey ? (
        <UnlockCard
          projectName={project.name}
          unlocking={session.unlocking}
          lockReason={session.lockReason}
          idleTimeoutMs={idleTimeoutMs}
          onUnlock={session.unlock}
        />
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {environments.length > 0 ? (
              <SegmentedTabs
                label="Environments"
                value={activeEnvironmentId ?? ""}
                onChange={onSelectEnvironment}
                options={environments.map((environment) => ({
                  value: environment.id,
                  label: environment.name,
                }))}
              />
            ) : (
              <p className="text-sm text-muted-foreground">No environments yet.</p>
            )}
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
              <ShieldCheck
                className="size-3.5 text-green-700 dark:text-green-400"
                aria-hidden="true"
              />
              Unlocked in memory
            </span>
          </div>

          {environments.length === 0 ? (
            <DashboardCard title="Environments">
              <EmptyState
                icon={FolderKanban}
                title="No environments yet"
                action={
                  canEdit && onCreateEnvironment ? (
                    <button
                      type="button"
                      onClick={() => {
                        setNewEnvironmentError("");
                        setNewEnvironmentOpen(true);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${primaryButton}`}
                    >
                      <Plus className="size-3" aria-hidden="true" />
                      New environment
                    </button>
                  ) : undefined
                }
              >
                {canEdit
                  ? "Create an environment like development or production to start adding secrets."
                  : "The project owner hasn't created an environment yet."}
              </EmptyState>
            </DashboardCard>
          ) : isLoadingEnvironment || !envData ? (
            <CardSkeleton label="secrets" rows={4} />
          ) : (
            <DashboardCard
              title={envData.environment.name}
              description={
                <span>
                  {pluralize(allSecrets.length, "secret")}
                  {canEdit
                    ? " · values decrypt in your browser"
                    : " · shared with you as read-only"}
                </span>
              }
              action={
                canEdit ? (
                  <button
                    type="button"
                    onClick={() => setDialog({ mode: "create" })}
                    className={rowActionButton}
                  >
                    <Plus className="size-3" aria-hidden="true" />
                    Add secret
                  </button>
                ) : (
                  <StatusLabel status="read-only" toneName="muted" />
                )
              }
              bodyClassName="p-0 sm:p-0"
              footer={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Project key v{project.keyVersion}</span>
                  <span aria-hidden="true">·</span>
                  <span>Locks after {vaultIdleLabel(idleTimeoutMs)} idle or on tab close</span>
                </span>
              }
            >
              <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <label className="relative block sm:w-64">
                  <span className="sr-only">Search secrets</span>
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search keys…"
                    className="w-full border border-border bg-background py-1.5 pr-2.5 pl-8 text-xs text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/50 focus-visible:border-foreground focus-visible:outline-none"
                  />
                </label>
                {folders.length > 0 && (
                  <Select
                    value={folderFilter}
                    onChange={setFolderFilter}
                    aria-label="Filter by folder"
                    className="sm:w-48"
                    options={[
                      { value: "all", label: "All folders" },
                      { value: "root", label: "Root" },
                      ...folders.map((folder) => ({
                        value: folder.id,
                        label: folder.path || folder.name,
                      })),
                    ]}
                  />
                )}
              </div>

              {allSecrets.length === 0 ? (
                <div className="p-4 sm:p-5">
                  <EmptyState
                    icon={KeyRound}
                    title={`No secrets in ${envData.environment.name}`}
                    action={
                      canEdit ? (
                        <button
                          type="button"
                          onClick={() => setDialog({ mode: "create" })}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs ${primaryButton}`}
                        >
                          <Plus className="size-3" aria-hidden="true" />
                          Add your first secret
                        </button>
                      ) : undefined
                    }
                  >
                    {canEdit
                      ? "Add a value and it will be encrypted in your browser before it is saved."
                      : "The project owner hasn't added any secrets to this environment yet."}
                  </EmptyState>
                </div>
              ) : filteredSecrets.length === 0 ? (
                <div className="p-4 sm:p-5">
                  <EmptyState icon={Search} title="No secrets match">
                    Try a different key name or folder filter.
                  </EmptyState>
                </div>
              ) : (
                <SecretList
                  key={envData.environment.id}
                  secrets={filteredSecrets}
                  folders={folders}
                  projectKey={projectKey}
                  canEdit={canEdit}
                  onEdit={(secret) => setDialog({ mode: "edit", secret })}
                  onDelete={(secret) => {
                    setDeleteError("");
                    setDeleteTarget(secret);
                  }}
                />
              )}
            </DashboardCard>
          )}

          {dialog?.mode === "create" && envData && (
            <SecretDialog
              mode="create"
              projectKey={projectKey}
              folders={folders}
              defaultFolderId={activeFolderId}
              onClose={() => setDialog(null)}
              onCreate={async (input) => {
                await onCreateSecret({
                  ...input,
                  environmentId: envData.environment.id,
                  expectedKeyVersion: keyVersion,
                });
              }}
            />
          )}

          {dialog?.mode === "edit" && envData && (
            <SecretDialog
              mode="edit"
              projectKey={projectKey}
              secret={dialog.secret}
              folders={folders}
              onClose={() => setDialog(null)}
              onUpdate={async ({ secretId, updates }) => {
                await onUpdateSecret({
                  secretId,
                  updates,
                  expectedKeyVersion: keyVersion,
                });
              }}
            />
          )}

          <Dialog
            open={deleteTarget !== null}
            onClose={() => {
              if (!deleteBusy) {
                setDeleteTarget(null);
                setDeleteError("");
              }
            }}
            closeOnBackdrop={!deleteBusy}
            labelledBy={deleteTitleId}
          >
            <div className="ph-no-capture space-y-4 p-5">
              <div className="space-y-1.5">
                <h2 id={deleteTitleId} className="text-base font-semibold text-foreground">
                  Delete secret
                </h2>
                <p className="text-sm leading-relaxed text-foreground/70">
                  Delete <code className="font-mono text-foreground">{deleteTarget?.key}</code> from{" "}
                  {envData?.environment.name ?? "this environment"}? The current value moves to
                  secret history and can be restored from the CLI.
                </p>
              </div>
              {deleteError && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                  {deleteError}
                </p>
              )}
              <div className="flex flex-col-reverse gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError("");
                  }}
                  disabled={deleteBusy}
                  className={`flex-1 px-4 py-2 text-sm ${secondaryButton}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleteBusy}
                  aria-busy={deleteBusy}
                  className={`flex-1 px-4 py-2 text-sm ${dangerButton}`}
                >
                  {deleteBusy ? "Deleting…" : "Delete secret"}
                </button>
              </div>
            </div>
          </Dialog>

          <NewEnvironmentDialog
            open={newEnvironmentOpen}
            busy={newEnvironmentBusy}
            error={newEnvironmentError}
            onClose={() => setNewEnvironmentOpen(false)}
            onCreate={handleCreateEnvironment}
          />
        </>
      )}
    </div>
  );
}
