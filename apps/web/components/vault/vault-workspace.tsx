"use client";

import { cn } from "@repo/ui/lib/utils";
import { Folder, KeyRound, Lock, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/dashboard/page-header";
import {
  CopyButton,
  dashboardInput,
  DashboardCard,
  EmptyState,
  ListSkeleton,
} from "@/components/dashboard/primitives";
import { Dialog } from "@/components/dialog";
import { DotSpinner } from "@/components/dot-spinner";
import { Select } from "@/components/select";
import type { UnlockMethods } from "@/hooks/useUnlockMethods";
import {
  VAULT_IDLE_TIMEOUT_MS,
  useVaultSession,
  type VaultUnlockResult,
} from "@/hooks/useVaultSession";
import { useFormat } from "@/lib/format";
import { Trans, useI18n } from "@/lib/i18n";
import type { OpenedKey } from "@/lib/recovery";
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
import { KeySetup, useKeySetup, type VaultUser } from "./key-setup";
import { SecretDialog } from "./secret-dialog";
import { SecretList } from "./secret-list";
import { ResetPasswordCard, UnlockCard } from "./unlock-card";
import { type OfferKind, UnlockNotice, UnlockOffer, useUnlockOffer } from "./unlock-offer";

/** What stands between the unlock and the secrets, or over them. */
type AfterUnlock = "reset" | "password_saved" | OfferKind | null;

type SecretDialogState = { mode: "create" } | { mode: "edit"; secret: VaultSecret } | null;

interface VaultWorkspaceProps {
  project: VaultProject;
  user: VaultUser;
  userKeys: VaultUserKeys | null;
  methods: UnlockMethods;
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
  const { t } = useI18n();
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
      setLocalError(t("vault.environmentRequired"));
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
          <h2 id={titleId} className="text-lg font-medium tracking-tight">
            {t("vault.newEnvironment")}
          </h2>
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="block text-sm text-foreground/70">
              {t("settings.name")}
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
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={busy || name.trim().length === 0}
              aria-busy={busy}
              className={`flex-1 min-h-11 px-4 text-sm ${primaryButton}`}
            >
              {busy && <DotSpinner inline />}
              {t(busy ? "settings.apiKeys.creating" : "vault.createEnvironment")}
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
  const { t } = useI18n();
  const groupName = useId();

  return (
    <div className="scrollbar-none flex items-center gap-1 overflow-x-auto p-2.5 lg:flex-col lg:items-stretch lg:gap-0 lg:p-0">
      <div role="radiogroup" aria-label={t("vault.environments")} className="contents">
        {environments.map((environment) => {
          const selected = environment.id === activeId;
          return (
            <label
              key={environment.id}
              className={cn(
                "relative flex min-h-11 shrink-0 cursor-pointer items-center gap-3 px-3.5 text-sm font-medium transition-colors lg:min-h-12 lg:border-b lg:border-border lg:px-6",
                selected
                  ? "bg-electric-ink/10 text-ink"
                  : "text-foreground/65 hover:bg-foreground/[0.05] hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={groupName}
                value={environment.id}
                checked={selected}
                onChange={() => onSelect(environment.id)}
                className={`absolute inset-0 size-full cursor-pointer appearance-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground`}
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
          className={`flex min-h-11 shrink-0 items-center gap-2 px-3 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground lg:min-h-12 lg:px-6 ${focusRing}`}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {t("vault.newEnvironment")}
        </button>
      )}
    </div>
  );
}

export function VaultWorkspace({
  project,
  user,
  userKeys,
  methods,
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
}: VaultWorkspaceProps) {
  const { t } = useI18n();
  const idleLabel = useFormat().formatDuration(idleTimeoutMs);
  const session = useVaultSession({
    encryptedProjectKey: project.encryptedProjectKey,
    keyVersion: project.keyVersion,
    userKeys,
    idleTimeoutMs,
  });

  const keySetup = useKeySetup(userKeys !== null);
  const chooseOffer = useUnlockOffer(user.id, methods);
  const [afterUnlock, setAfterUnlock] = useState<AfterUnlock>(null);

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
    setAfterUnlock(null);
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
  const ownership = project.organizationName
    ? [project.organizationName, ...(canEdit ? [] : [t("vault.readOnly")])].join(" · ")
    : project.isOwner
      ? undefined
      : project.ownerName
        ? t("vault.sharedBy", { name: project.ownerName })
        : t("vault.sharedReadOnly");
  const description = [project.description, ownership].filter(Boolean).join(" · ");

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

  // Decided before the vault opens, so that nothing moves once the secrets are there.
  const handleUnlock = async (
    open: () => Promise<OpenedKey>,
    { forgot }: { forgot: boolean },
  ): Promise<VaultUnlockResult> => {
    let next: AfterUnlock = null;
    const result = await session.unlock(async () => {
      const opened = await open();
      next = forgot ? "reset" : chooseOffer(opened.openedWith);
      setAfterUnlock(next);
      return opened;
    });
    if (!next) session.forgetAccountKey();
    return result;
  };

  const closeAfterUnlock = () => {
    session.forgetAccountKey();
    setAfterUnlock(null);
  };

  const handleReset = async (password: string) => {
    const opened = session.accountKey();
    if (!opened) return session.lock("manual");
    await methods.resetPassword(opened, password);
    session.forgetAccountKey();
    setAfterUnlock("password_saved");
  };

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
      setDeleteError(vaultErrorMessage(error, t("vault.errorDelete")));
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
      setNewEnvironmentError(vaultErrorMessage(error, t("vault.errorEnvironment")));
    } finally {
      setNewEnvironmentBusy(false);
    }
  };

  return (
    <div className="ph-no-capture site-enter site-sheet">
      <PageHeader
        back={{ href: backHref, label: t("vault.allProjects") }}
        title={project.name}
        description={description}
        actions={
          <>
            <CopyButton
              value={project.id}
              label={t("dashboard.projects.copyId", { name: project.name })}
              className={cn("px-3 font-mono text-xs max-sm:-ms-3", !unlocked && "sm:-me-3")}
            >
              <span dir="ltr">
                {project.id.length > 10 ? `${project.id.slice(0, 10)}…` : project.id}
              </span>
            </CopyButton>
            <Link
              href={`/dashboard/projects/${project.id}/usage`}
              className={`inline-flex min-h-11 items-center px-3.5 text-sm ${secondaryButton}`}
            >
              {t("usage.title")}
            </Link>
            {unlocked && (
              <button
                type="button"
                onClick={handleLock}
                className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${secondaryButton}`}
              >
                <Lock className="size-3.5" aria-hidden="true" />
                {t("vault.lock")}
              </button>
            )}
          </>
        }
      />

      {keySetup.visible || !userKeys ? (
        <KeySetup
          user={user}
          userKeys={userKeys}
          methods={methods}
          setActive={keySetup.setActive}
          onFinished={async (privateKey) => {
            if (!privateKey) return;
            await session.unlock(async () => ({ privateKey, openedWith: "password" }));
            session.forgetAccountKey();
          }}
        />
      ) : !unlocked || !projectKey ? (
        <UnlockCard
          userKeys={userKeys}
          methods={methods}
          unlocking={session.unlocking}
          lockReason={session.lockReason}
          idleTimeoutMs={idleTimeoutMs}
          onUnlock={handleUnlock}
        />
      ) : afterUnlock === "reset" ? (
        <ResetPasswordCard onReset={handleReset} onSkip={closeAfterUnlock} />
      ) : (
        <>
          {afterUnlock === "password_saved" && (
            <UnlockNotice message={t("recovery.passwordSaved")} onClose={closeAfterUnlock} />
          )}
          {(afterUnlock === "passkey" || afterUnlock === "code") && (
            <UnlockOffer
              kind={afterUnlock}
              user={user}
              publicKey={userKeys.publicKey}
              methods={methods}
              accountKey={session.accountKey}
              onClose={closeAfterUnlock}
            />
          )}
          {environments.length === 0 ? (
            <DashboardCard title={t("vault.environments")}>
              <EmptyState
                icon={Folder}
                title={t("vault.noEnvironments")}
                action={
                  canEdit && onCreateEnvironment ? (
                    <button
                      type="button"
                      onClick={openNewEnvironment}
                      className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${primaryButton}`}
                    >
                      <Plus className="size-3" aria-hidden="true" />
                      {t("vault.newEnvironment")}
                    </button>
                  ) : undefined
                }
              >
                {t(canEdit ? "vault.noEnvironmentsOwner" : "vault.noEnvironmentsShared")}
              </EmptyState>
            </DashboardCard>
          ) : (
            <div
              data-fill
              className="grid min-w-0 flex-1 bg-background overflow-hidden lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15.5rem_minmax(0,1fr)]"
            >
              <div className="flex min-w-0 flex-col border-border max-lg:border-b lg:border-e">
                <EnvironmentRail
                  environments={environments}
                  activeId={activeEnvironmentId}
                  onSelect={onSelectEnvironment}
                  onCreate={canEdit && onCreateEnvironment ? openNewEnvironment : undefined}
                />
                <div className="mt-auto hidden p-6 text-xs leading-5 text-muted-foreground lg:block">
                  {t("vault.autoLock", { duration: idleLabel })}
                </div>
              </div>

              <div className="flex min-w-0 flex-col">
                <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-5 py-3 sm:px-6">
                  <label className="relative block min-w-0 flex-1 basis-40">
                    <span className="sr-only">{t("vault.searchSecrets")}</span>
                    <Search
                      className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchRef}
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t("vault.searchKeys")}
                      aria-keyshortcuts="/"
                      className={cn(dashboardInput, "min-h-11 ps-10")}
                    />
                  </label>
                  {folders.length > 0 && (
                    <Select
                      value={folderFilter}
                      onChange={setFolderFilter}
                      aria-label={t("vault.filterFolder")}
                      className="min-w-0 flex-1 basis-32 sm:w-44 sm:flex-none"
                      options={[
                        { value: "all", label: t("vault.allFolders") },
                        { value: "root", label: t("vault.rootFolder") },
                        ...folders.map((folder) => ({
                          value: folder.id,
                          label: folder.path || folder.name,
                        })),
                      ]}
                    />
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setDialog({ mode: "create" })}
                      disabled={!envData}
                      className={`inline-flex min-h-11 items-center justify-center gap-2 px-4 text-sm max-sm:w-full ${primaryButton}`}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      {t("vault.addSecret")}
                    </button>
                  )}
                </div>

                {isLoadingEnvironment || !envData ? (
                  <ListSkeleton label={t("dashboard.activity.secrets")} rows={6} />
                ) : allSecrets.length === 0 ? (
                  <div className="p-5 sm:p-8">
                    <EmptyState
                      icon={KeyRound}
                      title={t("vault.empty", { environment: envData.environment.name })}
                      action={
                        canEdit ? (
                          <button
                            type="button"
                            onClick={() => setDialog({ mode: "create" })}
                            className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 text-sm ${secondaryButton}`}
                          >
                            <Plus className="size-3" aria-hidden="true" />
                            {t("vault.addFirst")}
                          </button>
                        ) : undefined
                      }
                    >
                      {!canEdit && t("vault.emptyShared")}
                    </EmptyState>
                  </div>
                ) : filteredSecrets.length === 0 ? (
                  <div className="p-5 sm:p-8">
                    <EmptyState icon={Search} title={t("vault.noMatch")}>
                      {t("vault.noMatchHint")}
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
                    {t("dashboard.activity.secretCount", { count: allSecrets.length })}
                    <span className="lg:hidden">
                      {" · "}
                      {t("vault.autoLock", { duration: idleLabel })}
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
                  {t("vault.deleteSecret")}
                </h2>
                <p className="text-sm leading-relaxed text-foreground/70">
                  <Trans
                    id="vault.deleteText"
                    values={{
                      name: (
                        <code className="font-mono break-all text-foreground">
                          {deleteTarget?.key}
                        </code>
                      ),
                      environment: envData?.environment.name ?? t("team.environment"),
                    }}
                  />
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
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleteBusy}
                  aria-busy={deleteBusy}
                  className={`flex-1 min-h-11 px-4 text-sm ${dangerButton}`}
                >
                  {deleteBusy && <DotSpinner inline />}
                  {t(deleteBusy ? "settings.delete.deleting" : "vault.deleteSecret")}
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
