"use client";

import { cn } from "@repo/ui/lib/utils";
import { FolderKanban, KeyRound, Lock, Plus, Search, ShieldCheck } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  dashboardInput,
  DashboardCard,
  EmptyState,
  ListSkeleton,
  StatusLabel,
} from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { VAULT_IDLE_TIMEOUT_MS, useVaultSession, vaultIdleLabel } from "@/hooks/useVaultSession";
import { pluralize } from "@/lib/format";
import { vaultErrorMessage } from "@/lib/vault-errors";
import { dangerButton, focusRing, primaryButton, secondaryButton } from "@/lib/styles";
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
            <h2 id={titleId} className="text-lg font-medium tracking-tight">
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
              className={cn(dashboardInput, "min-h-11")}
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
              className={`flex-1 min-h-11 px-4 text-sm ${secondaryButton}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || name.trim().length === 0}
              aria-busy={busy}
              className={`flex-1 min-h-11 px-4 text-sm ${primaryButton}`}
            >
              {busy ? "Creating…" : "Create environment"}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

interface EnvironmentRailProps {
  environments: VaultEnvironment[];
  activeId: string | null;
  onSelect: (environmentId: string) => void;
  onCreate?: () => void;
}

/** Environments beside the secrets; a scrolling row above them on small screens. */
function EnvironmentRail({ environments, activeId, onSelect, onCreate }: EnvironmentRailProps) {
  const groupName = useId();

  return (
    <div className="scrollbar-none flex items-center gap-1 overflow-x-auto p-2.5 lg:flex-col lg:items-stretch lg:p-3">
      <div role="radiogroup" aria-label="Environments" className="contents">
        {environments.map((environment) => {
          const selected = environment.id === activeId;
          return (
            <label
              key={environment.id}
              className={cn(
                "relative flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-[0.625rem] px-3.5 text-sm font-medium transition-colors lg:min-h-10",
                selected
                  ? "bg-card text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_var(--border),0_1px_2px_rgb(38_24_84/0.06)]"
                  : "text-foreground/65 hover:bg-foreground/[0.05] hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={groupName}
                value={environment.id}
                checked={selected}
                onChange={() => onSelect(environment.id)}
                className={`absolute inset-0 size-full cursor-pointer appearance-none rounded-[0.625rem] ${focusRing}`}
              />
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full transition-colors",
                  selected ? "bg-electric-ink" : "bg-foreground/25",
                )}
              />
              <span className="truncate">{environment.name}</span>
            </label>
          );
        })}
      </div>
      {onCreate && (
        <button
          type="button"
          onClick={onCreate}
          className={`flex min-h-11 shrink-0 items-center gap-2 rounded-[0.625rem] px-3 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground lg:mt-1 lg:min-h-10 ${focusRing}`}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          New environment
        </button>
      )}
    </div>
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
  const searchRef = useRef<HTMLInputElement>(null);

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

  const openNewEnvironment = () => {
    setNewEnvironmentError("");
    setNewEnvironmentOpen(true);
  };

  // `/` moves to the search field, as in the terminal UI.
  useEffect(() => {
    if (!unlocked) return;
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select"))
        return;
      if (!searchRef.current || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      searchRef.current.focus();
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, [unlocked]);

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
    <div className="ph-no-capture site-enter site-sheet">
      <PageHeader
        back={{ href: backHref, label: "All projects" }}
        title={project.name}
        description={description}
        actions={
          unlocked ? (
            <button
              type="button"
              onClick={handleLock}
              className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${secondaryButton}`}
            >
              <Lock className="size-3.5" aria-hidden="true" />
              Lock vault
            </button>
          ) : undefined
        }
      />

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
          {environments.length === 0 ? (
            <DashboardCard title="Environments">
              <EmptyState
                icon={FolderKanban}
                title="No environments yet"
                action={
                  canEdit && onCreateEnvironment ? (
                    <button
                      type="button"
                      onClick={openNewEnvironment}
                      className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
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
          ) : (
            <div className="panel grid min-w-0 flex-1 overflow-hidden lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15.5rem_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col border-border bg-muted/45 max-lg:border-b lg:border-e">
                <EnvironmentRail
                  environments={environments}
                  activeId={activeEnvironmentId}
                  onSelect={onSelectEnvironment}
                  onCreate={canEdit && onCreateEnvironment ? openNewEnvironment : undefined}
                />
                <div className="mt-auto hidden space-y-1.5 p-5 text-xs leading-5 text-muted-foreground lg:block">
                  <p className="flex items-center gap-2 text-foreground/80">
                    <ShieldCheck
                      className="size-3.5 text-green-700 dark:text-green-400"
                      aria-hidden="true"
                    />
                    Unlocked in memory
                  </p>
                  <p>Project key v{project.keyVersion}</p>
                  <p>Locks after {vaultIdleLabel(idleTimeoutMs)} idle or on tab close</p>
                </div>
              </div>

              <div className="flex min-w-0 flex-col">
                <div className="flex flex-wrap items-center gap-2.5 border-b border-border p-3 sm:px-5">
                  <label className="relative block min-w-0 flex-1 basis-40">
                    <span className="sr-only">Search secrets</span>
                    <Search
                      className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchRef}
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search keys…"
                      aria-keyshortcuts="/"
                      className={cn(
                        dashboardInput,
                        "min-h-11 border-transparent bg-muted/60 ps-10",
                      )}
                    />
                  </label>
                  {folders.length > 0 && (
                    <Select
                      value={folderFilter}
                      onChange={setFolderFilter}
                      aria-label="Filter by folder"
                      className="min-w-0 flex-1 sm:w-44 sm:flex-none"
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
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => setDialog({ mode: "create" })}
                      disabled={!envData}
                      className={`inline-flex min-h-11 items-center justify-center gap-2 px-4 text-sm ${primaryButton}`}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      Add secret
                    </button>
                  ) : (
                    <StatusLabel status="read-only" toneName="muted" />
                  )}
                </div>

                {isLoadingEnvironment || !envData ? (
                  <ListSkeleton label="secrets" rows={6} />
                ) : allSecrets.length === 0 ? (
                  <div className="p-5 sm:p-8">
                    <EmptyState
                      icon={KeyRound}
                      title={`No secrets in ${envData.environment.name}`}
                      action={
                        canEdit ? (
                          <button
                            type="button"
                            onClick={() => setDialog({ mode: "create" })}
                            className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${secondaryButton}`}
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
                  <div className="p-5 sm:p-8">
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

                {envData && (
                  <p className="mt-auto border-t border-border px-5 py-3 text-[13px] leading-5 text-muted-foreground sm:px-6">
                    {pluralize(allSecrets.length, "secret")}
                    {canEdit
                      ? " · values decrypt in your browser"
                      : " · shared with you as read-only"}
                    <span className="lg:hidden">
                      {" "}
                      · project key v{project.keyVersion} · locks after{" "}
                      {vaultIdleLabel(idleTimeoutMs)} idle or on tab close
                    </span>
                  </p>
                )}
              </div>
            </div>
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
                <h2 id={deleteTitleId} className="text-lg font-medium tracking-tight">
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
                  className={`flex-1 min-h-11 px-4 text-sm ${secondaryButton}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleteBusy}
                  aria-busy={deleteBusy}
                  className={`flex-1 min-h-11 px-4 text-sm ${dangerButton}`}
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
