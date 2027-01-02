/** @jsxImportSource @opentui/react */
import { useKeyboard, useRenderer } from "@opentui/react";
import { extractErrorMessage, hasPassword } from "@repo/auth";
import { createProjectKey } from "@repo/crypto";
import { createLogger, trackEvent } from "@repo/logger";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LogoutConfirm } from "../components/auth/LogoutConfirm";
import { ApproveDeviceDialog } from "../components/home/ApproveDeviceDialog";
import { ChangePasswordDialog } from "../components/home/ChangePasswordDialog";
import { type HomeCommand, homeCommands } from "../components/home/commands";
import {
  HomeFrame,
  HomeSentence,
  HomeSkeletonFrame,
  useHomeLayout,
} from "../components/home/HomeFrame";
import { filterProjects, projectRow } from "../components/home/projectRow";
import { RecoveryDialog } from "../components/home/RecoveryDialog";
import { CheckoutRedirectModal } from "../components/modals/CheckoutRedirectModal";
import { ConfirmPaymentModal } from "../components/modals/ConfirmPaymentModal";
import { ProWelcomeModal } from "../components/modals/ProWelcomeModal";
import { DialogConfirm } from "../components/ui/DialogConfirm";
import { DialogPrompt } from "../components/ui/DialogPrompt";
import { DialogSelect } from "../components/ui/DialogSelect";
import { Field } from "../components/ui/Field";
import type { Hint } from "../components/ui/Hints";
import { ListHead, ScrollList } from "../components/ui/List";
import { ThemeDialog } from "../components/ui/ThemeDialog";
import { useUserKeys } from "../convex/hooks/useUserKeys";
import { useAppSession } from "../hooks/useAppSession";
import { useChangePassword } from "../hooks/useChangePassword";
import { useListNavigation } from "../hooks/useListNavigation";
import { useLoadingState } from "../hooks/useLoadingState";
import { usePaymentFlow } from "../hooks/usePaymentFlow";
import { usePendingDevices } from "../hooks/usePendingDevices";
import { useProjects } from "../hooks/useProjects";
import { useProUpgradeNotice } from "../hooks/useProUpgradeNotice";
import { useRecoveryCopies } from "../hooks/useRecoveryCopies";
import { useTaskQueue } from "../hooks/useTaskQueue";
import { useRouter } from "../router";
import type { Tone } from "../theme/types";
import { CHAR_LIMITS, DASHBOARD_URL } from "../utils/constants";
import { openUrl } from "../utils/ui";

const logger = createLogger("tui");

const RESTRICTED_SHARED_MESSAGE =
  "This shared project is restricted by the owner's plan. Ask the owner to upgrade to Pro.";
const PERSONAL = "your personal projects";

/** The one dialog that is open. A step that follows takes the place of the one before. */
type HomeDialog =
  | { kind: "none" }
  | { kind: "palette" }
  | { kind: "theme" }
  | { kind: "create" }
  | { kind: "rename"; id: string; name: string }
  | { kind: "archive"; id: string; name: string }
  | { kind: "logout" }
  /** `hasOld`: this device knows the current password, so it asks for it first. */
  | { kind: "password"; hasOld: boolean }
  | { kind: "recovery" }
  | { kind: "approve" };

const NO_DIALOG: HomeDialog = { kind: "none" };

function isPlain(key: { ctrl: boolean; meta: boolean; option: boolean }) {
  return !key.ctrl && !key.meta && !key.option;
}

export function HomePage() {
  useEffect(() => {
    trackEvent("tui_page_viewed", { page: "home" });
  }, []);
  const renderer = useRenderer();
  const layout = useHomeLayout();
  const { navigate } = useRouter();
  const { logout, requireUnlock } = useAppSession();
  const {
    attemptTask,
    showProgress,
    setTaskPending,
    continueTask,
    cancelTask,
    showSuccess,
    showError,
    isProcessing,
  } = useTaskQueue();

  const {
    archivedCount,
    projects,
    organizations,
    isLoading: isLoadingProjects,
    error: limitsError,
    gracePeriodDaysRemaining,
    refetch: refetchProjects,
    createProject,
    renameProject,
    archiveProject,
  } = useProjects();

  const { publicKey, hasKeys, isLoading: isLoadingKeys } = useUserKeys();
  const { copies, failed: copiesFailed } = useRecoveryCopies(publicKey);
  const pendingDevices = usePendingDevices();

  // The skeleton stays until the projects and the keys are both there, and never comes back.
  const [loaded, setLoaded] = useState(false);
  if (!loaded && !isLoadingProjects && !isLoadingKeys) setLoaded(true);

  const [filter, setFilter] = useState<{ query: string; editing: boolean } | null>(null);
  const query = filter?.query ?? "";
  const shown = useMemo(
    () => (query ? filterProjects(projects, query) : projects),
    [projects, query],
  );

  const navigation = useListNavigation({
    items: shown,
    pageSize: layout.listHeight,
    onSelect: (index) => {
      const project = shown[index];
      if (project?.status === "restricted" && !project.isOwner) {
        showError(RESTRICTED_SHARED_MESSAGE);
        return;
      }
      if (project)
        navigate({
          name: "project",
          projectId: project.id,
          projectName: project.name,
          projectStatus: project.status,
        });
    },
  });
  // A new filter starts at its best match.
  const resetNavigation = navigation.reset;
  useEffect(() => {
    resetNavigation();
  }, [query, resetNavigation]);

  const payment = usePaymentFlow();
  const loading = useLoadingState(["creating", "renaming", "archiving"] as const);

  const [dialog, setDialog] = useState<HomeDialog>(NO_DIALOG);
  // Why the last try of the open dialog was refused.
  const [dialogError, setDialogError] = useState<string | null>(null);
  const openDialog = useCallback((next: HomeDialog) => {
    setDialogError(null);
    setDialog(next);
  }, []);
  const closeDialog = useCallback(() => openDialog(NO_DIALOG), [openDialog]);

  const proNotice = useProUpgradeNotice(() => {
    // The welcome is a dialog too, so whatever is open gives way to it.
    closeDialog();
    payment.closeAll();
    refetchProjects();
  });

  // Null creates a personal project.
  const [createInId, setCreateInId] = useState<string | null>(null);
  const createInOrganization = organizations.find((item) => item.id === createInId) ?? null;

  const passwordChange = useChangePassword({
    onChanged: () => {
      closeDialog();
      showSuccess("Password changed. Your other devices ask for the new one");
    },
    onLocalSaveFailed: (message) => {
      closeDialog();
      showError(message);
      requireUnlock();
    },
  });

  // NOTE: The project can vanish (archived elsewhere, access revoked); its dialog goes with it.
  const dialogProjectId = dialog.kind === "rename" || dialog.kind === "archive" ? dialog.id : null;
  const dialogProjectGone =
    dialogProjectId !== null && !projects.some((project) => project.id === dialogProjectId);
  useEffect(() => {
    if (dialogProjectGone) closeDialog();
  }, [dialogProjectGone, closeDialog]);

  const showSetupRequiredError = useCallback(() => {
    showError(
      hasKeys
        ? "Unlock your master password to continue."
        : "Create a master password first to generate your encryption keys.",
    );
  }, [hasKeys, showError]);

  const handleCreateProject = async (name: string, confirmPayment = false) => {
    if (!hasKeys || !publicKey) {
      logger.error("Cannot create project: User has no keys");
      closeDialog();
      showSetupRequiredError();
      return;
    }

    await loading.run("creating", async () => {
      setDialogError(null);
      const message = `Creating project "${name}"...`;

      const create = async () => {
        const { encryptedProjectKey } = await createProjectKey(publicKey);
        return await createProject(
          name,
          encryptedProjectKey,
          confirmPayment,
          createInOrganization?.id,
        );
      };
      let result: Awaited<ReturnType<typeof create>> | undefined;
      if (confirmPayment) {
        result = await continueTask(create);
      } else {
        // NOTE: Running, not done, until we know whether a payment prompt is needed.
        showProgress(message);
        try {
          result = await create();
        } catch (error) {
          // The name stays in the dialog, with the reason under it.
          cancelTask();
          trackEvent("project_created", { success: false });
          setDialogError(extractErrorMessage(error));
          return;
        }
      }

      if (!result) {
        trackEvent("project_created", { success: false });
        if (confirmPayment) payment.closeConfirmation();
        return;
      }

      // The result, or the question about the payment, takes the place of the dialog.
      closeDialog();
      const outcome = payment.handleResult(result, "project", name);
      if (outcome === "success") {
        trackEvent("project_created", { success: true, confirmed_payment: confirmPayment });
      } else if (outcome === "requiresConfirmation") {
        // Not running while the person decides: the payment dialog takes keys only then.
        setTaskPending(message);
      }
    });
  };

  const handleRenameProject = async (name: string, projectId: string) => {
    const currentProject = projects.find((project) => project.id === projectId);
    if (!currentProject || name === currentProject.name) {
      closeDialog();
      return;
    }
    await loading.run("renaming", async () => {
      setDialogError(null);
      showProgress(`Renaming project to "${name}"...`);
      try {
        await renameProject(projectId, name);
      } catch (error) {
        cancelTask();
        trackEvent("project_renamed", { success: false });
        setDialogError(extractErrorMessage(error));
        return;
      }
      trackEvent("project_renamed", { success: true });
      showSuccess(`Project renamed to "${name}"`);
      closeDialog();
    });
  };

  const handleArchiveProject = async (id: string, name: string) => {
    closeDialog();
    await loading.run("archiving", async () => {
      const archived = await attemptTask(`Archiving "${name}"...`, () => archiveProject(id));
      trackEvent("project_archived", { success: archived });
      if (archived) showSuccess(`"${name}" archived`);
    });
  };

  const selectedProject = shown[navigation.selectedIndex];
  const canManage = selectedProject?.canManage === true;

  const startCreate = () => {
    if (isLoadingKeys) return;
    if (hasKeys && publicKey) {
      setCreateInId(null);
      openDialog({ kind: "create" });
    } else showSetupRequiredError();
  };

  const requireManagedProject = (action: string, onAllowed: (id: string, name: string) => void) => {
    if (!selectedProject) return;
    if (selectedProject.canManage) {
      onAllowed(selectedProject.id, selectedProject.name);
    } else {
      showError(`Only the project owner or an organization admin can ${action} it.`);
    }
  };

  const startRename = () =>
    requireManagedProject("rename", (id, name) => openDialog({ kind: "rename", id, name }));

  const startArchive = () =>
    requireManagedProject("archive", (id, name) => openDialog({ kind: "archive", id, name }));

  const startChangePassword = () => {
    void hasPassword().then((hasOld) => openDialog({ kind: "password", hasOld }));
  };

  const openDashboard = () => {
    trackEvent("tui_open_dashboard");
    void openUrl(DASHBOARD_URL);
  };

  const confirmLogout = () => {
    closeDialog();
    showProgress("Logging out...");
    logout().then(
      () => showSuccess("Logged out"),
      (error: unknown) => {
        logger.error("Logout failed:", error);
        showError(`Could not log out. ${extractErrorMessage(error)}`);
      },
    );
  };

  const runCommand = (command: HomeCommand) => {
    // The palette closes first; a command that asks something opens its own dialog in its place.
    closeDialog();
    switch (command) {
      case "open":
        navigation.select();
        break;
      case "new":
        startCreate();
        break;
      case "rename":
        startRename();
        break;
      case "archive":
        startArchive();
        break;
      case "theme":
        openDialog({ kind: "theme" });
        break;
      case "dashboard":
        openDashboard();
        break;
      case "password":
        startChangePassword();
        break;
      case "recovery":
        openDialog({ kind: "recovery" });
        break;
      case "approve":
        openDialog({ kind: "approve" });
        break;
      case "logout":
        openDialog({ kind: "logout" });
        break;
      case "quit":
        renderer.destroy();
        break;
    }
  };

  useKeyboard((key) => {
    if (!loaded) {
      if (key.name === "q" && isPlain(key)) renderer.destroy();
      return;
    }
    if (proNotice.visible) return;
    if (dialog.kind === "create") {
      // The prompt takes the name; tab picks where the project goes.
      if (key.name === "tab" && organizations.length > 0 && !loading.isLoading("creating")) {
        const ids = [null, ...organizations.map((item) => item.id)];
        setCreateInId(ids[(ids.indexOf(createInId) + 1) % ids.length] ?? null);
      }
      return;
    }
    // Every dialog takes its own keys.
    if (dialog.kind !== "none" || payment.isModalOpen) return;
    if (filter?.editing) {
      if (key.name === "up") navigation.moveUp();
      else if (key.name === "down") navigation.moveDown();
      return;
    }
    if (isProcessing || loading.anyLoading()) return;

    if ((key.name === "l" && key.ctrl) || key.sequence === "\x0C") {
      openDialog({ kind: "logout" });
      return;
    }
    if (key.ctrl && (key.name === "p" || key.name === "k")) {
      openDialog({ kind: "palette" });
      return;
    }

    if (!isPlain(key) && !["up", "down", "right"].includes(key.name)) return;

    if (key.name === "k" || key.name === "up") {
      navigation.moveUp();
    } else if (key.name === "j" || key.name === "down") {
      navigation.moveDown();
    } else if (key.name === "return" || key.name === "l" || key.name === "right") {
      navigation.select();
    } else if (key.sequence === "/") {
      setFilter({ query, editing: true });
    } else if (key.name === "escape") {
      setFilter(null);
    } else if (key.name === "d") {
      startArchive();
    } else if (key.name === "n") {
      startCreate();
    } else if (key.name === "u") {
      startRename();
    } else if (key.name === "p") {
      startChangePassword();
    } else if (key.name === "r") {
      openDialog({ kind: "recovery" });
    } else if (key.name === "a") {
      openDialog({ kind: "approve" });
    } else if (key.name === "g") {
      openDashboard();
    } else if (key.sequence === "?") {
      openDialog({ kind: "palette" });
    } else if (key.name === "q") {
      renderer.destroy();
    }
  });

  const commands = useMemo(
    () => homeCommands({ hasSelection: selectedProject !== undefined, canManage }),
    [selectedProject, canManage],
  );

  const covered = dialog.kind !== "none" || payment.isModalOpen || proNotice.visible;
  const busy = isProcessing || loading.anyLoading();
  const hints: Hint[] = filter?.editing
    ? [
        { key: "enter", label: "done" },
        { key: "↑↓", label: "move" },
        { key: "esc", label: "clear" },
      ]
    : [
        { key: "enter", label: "open", disabled: busy || !selectedProject },
        { key: "n", label: "new", disabled: busy },
        filter
          ? { key: "esc", label: "clear filter", disabled: busy }
          : { key: "/", label: "filter", disabled: busy },
        { key: "u", label: "rename", disabled: busy || !canManage },
        { key: "d", label: "archive", disabled: busy || !canManage },
      ];

  const notice: { text: string; tone?: Tone } | null =
    pendingDevices.length > 0
      ? { text: "A device is waiting for your approval. Press a to answer it.", tone: "info" }
      : gracePeriodDaysRemaining !== null
        ? {
            text: `Pro has ended. Extra projects become read-only in ${gracePeriodDaysRemaining} day${
              gracePeriodDaysRemaining === 1 ? "" : "s"
            }. Press g to renew.`,
          }
        : limitsError !== null
          ? { text: "Your plan's limits could not be loaded." }
          : copies && !copies.recoveryCode && copies.passkeys === 0
            ? { text: "No recovery code: a lost password means lost secrets. Press r to make one." }
            : null;

  const empty = query
    ? `No project matches "${query}".`
    : archivedCount > 0
      ? "No active projects. Press n to create one."
      : "No projects yet. Press n to create one.";

  return (
    <>
      {loaded ? (
        <HomeFrame
          layout={layout}
          hints={hints}
          notice={notice}
          palette={!filter?.editing}
          head={
            filter ? (
              <Field
                width={layout.width}
                prefix="/"
                placeholder="Filter projects"
                maxLength={CHAR_LIMITS.envName}
                focused={filter.editing && !covered}
                allowEmpty
                resubmit
                onChange={(value) =>
                  setFilter((current) =>
                    current && current.query !== value ? { ...current, query: value } : current,
                  )
                }
                onSubmit={(value) => setFilter(value ? { query: value, editing: false } : null)}
                onCancel={() => setFilter(null)}
              />
            ) : (
              <ListHead
                label="Projects"
                count={projects.length > 0 ? String(projects.length) : undefined}
                width={layout.width}
              />
            )
          }
        >
          {shown.length === 0 ? (
            <HomeSentence text={empty} width={layout.width} />
          ) : (
            <ScrollList
              items={shown}
              selectedIndex={navigation.selectedIndex}
              offset={navigation.scrollOffset}
              width={layout.width}
              height={layout.listHeight}
              row={projectRow}
              itemKey={(project) => project.id}
            />
          )}
        </HomeFrame>
      ) : (
        <HomeSkeletonFrame layout={layout} />
      )}

      {dialog.kind === "palette" && (
        <DialogSelect
          title="Commands"
          options={commands}
          onSelect={(option) => runCommand(option.value)}
          onClose={closeDialog}
        />
      )}
      {dialog.kind === "theme" && <ThemeDialog onClose={closeDialog} />}
      {dialog.kind === "create" && (
        <DialogPrompt
          title="New project"
          label={
            organizations.length > 0 ? `In ${createInOrganization?.name ?? PERSONAL}` : undefined
          }
          placeholder="Name"
          maxLength={CHAR_LIMITS.envName}
          action="create"
          hints={organizations.length > 0 ? [{ key: "tab", label: "organization" }] : []}
          error={dialogError}
          busy={loading.isLoading("creating")}
          onSubmit={(name) => void handleCreateProject(name)}
          onClose={closeDialog}
        />
      )}
      {dialog.kind === "rename" && (
        <DialogPrompt
          key={dialog.id}
          title="Rename project"
          initialValue={dialog.name}
          maxLength={CHAR_LIMITS.envName}
          action="rename"
          error={dialogError}
          busy={loading.isLoading("renaming")}
          onSubmit={(name) => void handleRenameProject(name, dialog.id)}
          onClose={closeDialog}
        />
      )}
      {dialog.kind === "archive" && (
        <DialogConfirm
          title={`Archive "${dialog.name}"?`}
          message="It leaves your projects, and its secrets can no longer be read or changed."
          action="archive"
          destructive
          onConfirm={() => void handleArchiveProject(dialog.id, dialog.name)}
          onClose={closeDialog}
        />
      )}
      {dialog.kind === "logout" && (
        <LogoutConfirm onConfirm={confirmLogout} onClose={closeDialog} />
      )}
      {dialog.kind === "password" && (
        <ChangePasswordDialog
          hasOld={dialog.hasOld}
          busy={passwordChange.isChanging}
          error={passwordChange.error}
          onSubmit={(currentPassword, newPassword) =>
            void passwordChange.changePassword(currentPassword, newPassword)
          }
          onForgot={passwordChange.reset}
          onClose={() => {
            closeDialog();
            passwordChange.reset();
          }}
        />
      )}

      {dialog.kind === "recovery" && (
        <RecoveryDialog copies={copies} failed={copiesFailed} onClose={closeDialog} />
      )}
      {dialog.kind === "approve" && (
        <ApproveDeviceDialog devices={pendingDevices} onClose={closeDialog} />
      )}

      <CheckoutRedirectModal checkoutUrl={payment.checkoutUrl} onClose={payment.closeCheckout} />

      <ProWelcomeModal visible={proNotice.visible} onClose={proNotice.dismiss} />

      <ConfirmPaymentModal
        visible={payment.confirmationModal.visible}
        type={payment.confirmationModal.type}
        itemName={payment.confirmationModal.itemName}
        message={payment.confirmationModal.message}
        onConfirm={() => {
          const { itemName } = payment.confirmationModal;
          if (itemName) void handleCreateProject(itemName, true);
        }}
        onCancel={() => {
          cancelTask();
          payment.closeConfirmation();
        }}
      />
    </>
  );
}
