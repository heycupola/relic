/** @jsxImportSource @opentui/react */
import { useKeyboard, useRenderer } from "@opentui/react";
import { extractErrorMessage } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { useEffect, useMemo, useRef, useState } from "react";
import { useBulkImport } from "../../hooks/useBulkImport";
import { useCollaboratorActions } from "../../hooks/useCollaboratorActions";
import { useProjectItemActions } from "../../hooks/useProjectItemActions";
import type { useProjectPage } from "../../hooks/useProjectPage";
import type { useSessionUnlock } from "../../hooks/useSessionUnlock";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import type { ProjectStatus, ViewLevel } from "../../types/models";
import { formatEnvValue } from "../../utils/bulkImport";
import {
  CLIPBOARD_CLEAR_DELAY_MS,
  clearClipboardIfUnchanged,
  copyText,
  getClipboard,
} from "../../utils/clipboard";
import { DASHBOARD_URL } from "../../utils/constants";
import { fuzzyFilter } from "../../utils/fuzzy";
import {
  buildProjectItems,
  describeItems,
  type ProjectLocation,
  secretsInView,
} from "../../utils/projectItems";
import { openUrl } from "../../utils/ui";
import { AgentRunsModal } from "../modals/AgentRunsModal";
import { ApproveMembersModal } from "../modals/ApproveMembersModal";
import { BulkImportModal } from "../modals/BulkImportModal";
import { CheckoutRedirectModal } from "../modals/CheckoutRedirectModal";
import { ConfirmPaymentModal } from "../modals/ConfirmPaymentModal";
import { ManageCollaboratorsModal } from "../modals/ManageCollaboratorsModal";
import { ProWelcomeModal } from "../modals/ProWelcomeModal";
import { SecretHistoryModal } from "../modals/SecretHistoryModal";
import { UsageModal } from "../modals/UsageModal";
import { DialogSelect } from "../ui/DialogSelect";
import { printable } from "../ui/segments";
import { type Badge, Shell, useShellLayout } from "../ui/Shell";
import { ThemeDialog } from "../ui/ThemeDialog";
import { type CommandId, FILTER_HINTS, projectCommands, projectHints } from "./commands";
import { noEnvironments, noItems, projectNotice } from "./notices";
import { Pane, type PaneFilter } from "./Pane";
import { ITEM_DIALOGS, type ItemDialog, ProjectDialogs } from "./ProjectDialogs";
import { environmentRow, itemRow, keyColumnWidth, rightColumns } from "./rows";
import { useListCursor } from "./useListCursor";
import { useRevealedValues } from "./useRevealedValues";
import { type PolicyTarget, useRotationPolicy } from "./useRotationPolicy";

export interface ProjectScreenProps {
  /** The name and state the project was opened with, until its own data is there. */
  projectName: string;
  projectStatus: ProjectStatus;
  data: ReturnType<typeof useProjectPage>;
  /** The person's plan lets them write. */
  canWrite: boolean;
  /** Devices of this person that wait to be unlocked by this one. */
  waitingDevices?: number;
  /** The note that the account has just become Pro. */
  proNotice: { visible: boolean; dismiss: () => void };
  unlock: ReturnType<typeof useSessionUnlock>;
  /** Back to the list of projects. */
  onLeave: () => void;
}

/**
 * A body at least this wide shows the environments beside what is in one of them: a terminal of
 * 100 columns. Under it the sidebar would leave a shown value only a few cells, so the default
 * 80 columns get one list at a time.
 */
const WIDE_BODY = 96;
const SIDEBAR_WIDTH = 26;
const PANE_GAP = 2;
/** How long the highlight has to rest on an environment before its preview is loaded. */
const PREVIEW_DELAY_MS = 150;

const MANAGERS_ONLY_MESSAGE =
  "Only the project owner or an organization admin can manage collaborators";
const READ_ONLY_MESSAGE = "This project is read-only while it's restricted";
const SHARED_READ_ONLY_MESSAGE =
  "This project is shared with you as read-only. Ask the owner to make changes.";

const STATUS_BADGES: Record<ProjectStatus, Badge | null> = {
  owned: null,
  shared: { text: "shared", tone: "info" },
  restricted: { text: "restricted", tone: "warning" },
  archived: { text: "archived", tone: "warning" },
};

const BACK_KEYS = ["escape", "backspace", "h", "left"];
const ARROW_KEYS = ["up", "down", "left", "right"];

/** The dialogs the screen opens itself. The hooks it uses open the others. */
type ScreenDialog =
  | "none"
  | "palette"
  | "theme"
  | "manageCollaborators"
  | "approveMembers"
  | "secretHistory"
  | "agentRuns"
  | "usage"
  | "bulkImport";

/** The one dialog that is open. */
type Overlay = ScreenDialog | ItemDialog | "pro" | "checkout" | "payment";

function isPlain(key: { ctrl: boolean; meta: boolean; option: boolean }) {
  return !key.ctrl && !key.meta && !key.option;
}

function narrowed<T extends { name: string }>(items: T[], filter: PaneFilter | null): T[] {
  return filter?.query ? fuzzyFilter(items, filter.query, (item) => item.name) : items;
}

/**
 * A project: its environments at the left and, beside them, the folders and secrets of the one
 * under the highlight. Enter moves the focus in, escape moves it back out.
 */
export function ProjectScreen({
  projectName,
  projectStatus: initialStatus,
  data,
  canWrite,
  waitingDevices = 0,
  proNotice,
  unlock,
  onLeave,
}: ProjectScreenProps) {
  const theme = useTheme();
  const renderer = useRenderer();
  const { bodyWidth, bodyHeight } = useShellLayout();
  const { isProcessing, showError, showSuccess, attemptTask } = useTaskQueue();

  const {
    project,
    canEdit,
    canManage,
    projectKey,
    environments,
    folders,
    secrets,
    loadedEnvironmentId,
    isLoadingSecrets,
    secretsError,
    loadEnvironment,
    decryptSecrets,
    deleteSecret,
    pendingRotation,
    pendingGrant,
    refetchProject,
    reloadProjectKey,
  } = data;

  const [viewLevel, setViewLevel] = useState<ViewLevel>("environments");
  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState(false);
  const [dialog, setDialog] = useState<ScreenDialog>("none");
  const [sideFilter, setSideFilter] = useState<PaneFilter | null>(null);
  const [mainFilter, setMainFilter] = useState<PaneFilter | null>(null);
  const closeDialog = () => setDialog("none");

  const projectStatus: ProjectStatus =
    data.liveStatus ?? (project?.isArchived ? "archived" : initialStatus);
  const displayName = project?.name ?? projectName;
  const isRestricted = projectStatus === "restricted" || projectStatus === "archived";
  const isViewer = !!project && !canEdit;
  const isReadOnly = isRestricted || isViewer;
  const waitingMembers = pendingGrant?.members.filter((member) => member.publicKey !== null) ?? [];

  // A pane is a free row, the line over its list, the list, and a free row under it.
  const wide = bodyWidth >= WIDE_BODY;
  const sideWidth = wide ? SIDEBAR_WIDTH : bodyWidth;
  const mainWidth = wide ? bodyWidth - SIDEBAR_WIDTH - PANE_GAP : bodyWidth;
  const listHeight = Math.max(1, bodyHeight - 3);

  const inSidebar = viewLevel === "environments";
  const envItems = useMemo(
    () =>
      buildProjectItems(
        { viewLevel: "environments", environmentId: null, folderId: null },
        environments,
        [],
        [],
      ),
    [environments],
  );
  const shownEnvs = useMemo(() => narrowed(envItems, sideFilter), [envItems, sideFilter]);
  const envCursor = useListCursor(shownEnvs, listHeight);

  // The environment the main pane shows: the one that was opened, or the one under the highlight.
  const previewEnvId = inSidebar ? (envCursor.item?.id ?? null) : null;
  const shownEnvId = inSidebar ? previewEnvId : selectedEnvId;
  const shownEnv = environments.find((environment) => environment.id === shownEnvId);
  const selectedFolder = folders.find((folder) => folder.id === selectedFolderId);
  const isEnvLoaded = shownEnvId !== null && loadedEnvironmentId === shownEnvId;
  const loadError = secretsError?.environmentId === shownEnvId ? secretsError : null;
  // The rows stay while an environment is loaded again, but they may be old until it is done.
  // Nothing reads their values then, and after a failure they are still not edited: saving
  // would write old values over newer ones.
  const canReadValues = !inSidebar && isEnvLoaded && !isLoadingSecrets;
  const reloadFailed = isEnvLoaded && loadError !== null;
  const canEditValues = canReadValues && !reloadFailed;
  const mainLevel: ViewLevel = viewLevel === "folder" ? "folder" : "environment";

  const location = useMemo<ProjectLocation>(
    () => ({ viewLevel, environmentId: selectedEnvId, folderId: selectedFolderId }),
    [viewLevel, selectedEnvId, selectedFolderId],
  );
  const secretsInLocation = useMemo(() => secretsInView(secrets, location), [secrets, location]);

  // NOTE: The preview beside the sidebar never asks for values, and going back to it drops them.
  const revealed = useRevealedValues({
    show: showSecrets && !inSidebar,
    secrets: secretsInLocation,
    decryptSecrets,
    onFailed: (error) => {
      setShowSecrets(false);
      showError(extractErrorMessage(error));
    },
  });

  const allMainItems = useMemo(
    () =>
      isEnvLoaded
        ? buildProjectItems(
            { viewLevel: mainLevel, environmentId: shownEnvId, folderId: selectedFolderId },
            environments,
            folders,
            secrets,
            revealed.values,
          )
        : [],
    [
      isEnvLoaded,
      mainLevel,
      shownEnvId,
      selectedFolderId,
      environments,
      folders,
      secrets,
      revealed.values,
    ],
  );
  const mainItems = useMemo(() => narrowed(allMainItems, mainFilter), [allMainItems, mainFilter]);
  const mainCursor = useListCursor(mainItems, listHeight);

  const selectedItem = inSidebar ? envCursor.item : mainCursor.item;
  const selectedSecret = selectedItem?.type === "secret" ? selectedItem : null;
  const filter = inSidebar ? sideFilter : mainFilter;
  const setFilter = inSidebar ? setSideFilter : setMainFilter;
  const cursor = inSidebar ? envCursor : mainCursor;
  const typing = filter?.typing ?? false;

  // The page shows one skeleton until its environments and the first of them are there. After
  // that a list is only replaced by its skeleton while another environment is on the way.
  const firstLoadDone =
    !data.isLoadingEnvs &&
    (!wide ||
      environments.length === 0 ||
      data.environmentsError !== null ||
      secretsError !== null ||
      loadedEnvironmentId !== null);
  const settledRef = useRef(false);
  if (firstLoadDone) settledRef.current = true;
  const pageLoading = !settledRef.current;
  const mainLoading = pageLoading || (shownEnvId !== null && !isEnvLoaded && loadError === null);

  useEffect(() => {
    renderer.setTerminalTitle(`${printable(displayName)} · relic`);
    return () => renderer.setTerminalTitle("relic");
  }, [renderer, displayName]);

  // The preview: the environment under the highlight, once the highlight rests on it.
  useEffect(() => {
    if (!previewEnvId || loadedEnvironmentId === previewEnvId) return;
    const delay = loadedEnvironmentId === null ? 0 : PREVIEW_DELAY_MS;
    const timer = setTimeout(() => void loadEnvironment(previewEnvId), delay);
    return () => clearTimeout(timer);
  }, [previewEnvId, loadedEnvironmentId, loadEnvironment]);

  const keySignature = projectKey
    ? `${projectKey.keyVersion}:${projectKey.encryptedProjectKey}`
    : null;
  const lastKeySignatureRef = useRef(keySignature);
  const shownEnvIdRef = useRef(shownEnvId);
  shownEnvIdRef.current = shownEnvId;

  // A rotated project key leaves the loaded secrets unreadable, so they are loaded again.
  useEffect(() => {
    if (lastKeySignatureRef.current === keySignature) return;
    lastKeySignatureRef.current = keySignature;
    if (shownEnvIdRef.current) void loadEnvironment(shownEnvIdRef.current);
  }, [keySignature, loadEnvironment]);

  const openSelected = () => {
    if (inSidebar) {
      const environment = envCursor.item;
      if (!environment) return;
      setSelectedEnvId(environment.id);
      setViewLevel("environment");
      setSideFilter(null);
      mainCursor.reset();
      // The preview may be a while old. Loading it again changes its rows in place.
      void loadEnvironment(environment.id);
    } else if (mainCursor.item?.type === "folder") {
      setSelectedFolderId(mainCursor.item.id);
      setViewLevel("folder");
      setMainFilter(null);
      mainCursor.reset();
    }
  };

  const leaveEnvironment = () => {
    setShowSecrets(false);
    setSelectedFolderId(null);
    setSelectedEnvId(null);
    setViewLevel("environments");
    setMainFilter(null);
    envCursor.selectId(selectedEnvId);
  };

  const goBack = () => {
    if (viewLevel === "folder") {
      setSelectedFolderId(null);
      setViewLevel("environment");
      setMainFilter(null);
      mainCursor.selectId(selectedFolderId);
    } else if (viewLevel === "environment") {
      leaveEnvironment();
    } else {
      onLeave();
    }
  };

  const itemActions = useProjectItemActions({
    selectedEnvId,
    createEnvironment: data.createEnv,
    createFolder: data.createFolder,
    updateEnvironment: data.updateEnv,
    updateFolder: data.updateFolder,
    deleteEnvironment: data.removeEnv,
    deleteFolder: data.deleteFolder,
    deleteSecret,
    onDeleted: (item) => {
      if (item.type === "env" && selectedEnvId === item.id) {
        leaveEnvironment();
      } else if (item.type === "folder" && selectedFolderId === item.id) {
        setSelectedFolderId(null);
        setViewLevel("environment");
      }
    },
  });

  const policy = useRotationPolicy({
    setEnvRotationPolicy: data.setEnvRotationPolicy,
    setSecretRotationPolicy: data.setSecretRotationPolicy,
  });

  const collaborators = useCollaboratorActions({
    shareProject: data.shareProject,
    revokeShare: data.revokeShare,
    revokeShareWithRotation: data.revokeShareWithRotation,
    onChanged: refetchProject,
    onKeyRotated: reloadProjectKey,
  });
  const { payment } = collaborators;

  // An upgrade answers the payment question that led to it.
  const closePayments = payment.closeAll;
  useEffect(() => {
    if (proNotice.visible) closePayments();
  }, [proNotice.visible, closePayments]);

  const bulkImport = useBulkImport({
    visible: dialog === "bulkImport",
    location,
    allSecrets: secrets,
    renderer,
    onClose: closeDialog,
    updateSecretBulk: data.updateSecretBulk,
    deleteSecret,
  });

  const openingEditorRef = useRef(false);
  const openEditor = () =>
    unlock.requireUnlock(() => {
      if (openingEditorRef.current) return;
      openingEditorRef.current = true;
      decryptSecrets(secretsInLocation)
        .then((values) => {
          const failed = secretsInLocation.filter((s) => !values.has(s.id)).length;
          if (failed > 0) {
            showError(
              `Couldn't decrypt ${failed} secret${failed === 1 ? "" : "s"}. Reload the project and try again.`,
            );
            return;
          }
          bulkImport.open(secretsInLocation, values);
          setDialog("bulkImport");
        })
        .catch((error: unknown) => showError(extractErrorMessage(error)))
        .finally(() => {
          openingEditorRef.current = false;
        });
    });

  const toggleSecrets = () => {
    if (showSecrets) setShowSecrets(false);
    else if (canReadValues) unlock.requireUnlock(() => setShowSecrets(true));
  };

  const copySecret = (withKey: boolean) => {
    if (!canReadValues) return;
    const secret = secretsInLocation.find((s) => s.id === selectedSecret?.id);
    if (!secret) return;
    unlock.requireUnlock(() => {
      decryptSecrets([secret])
        .then(async (values) => {
          const value = values.get(secret.id);
          if (value === undefined) {
            showError(`Couldn't decrypt ${secret.key}. Reload the project and try again.`);
            return;
          }
          const text = withKey ? `${secret.key}=${formatEnvValue(value)}` : value;
          if (!(await copyText(getClipboard(renderer), text))) {
            showError("Couldn't access the clipboard");
            return;
          }
          trackEvent("secret_copied", { withKey });
          showSuccess(`Copied ${secret.key} · clears in ${CLIPBOARD_CLEAR_DELAY_MS / 1000}s`);
          setTimeout(
            () => void clearClipboardIfUnchanged(getClipboard(renderer), text),
            CLIPBOARD_CLEAR_DELAY_MS,
          );
        })
        .catch((error: unknown) => showError(extractErrorMessage(error)));
    });
  };

  const whenWritable = (action: () => void) => {
    if (isRestricted) showError(READ_ONLY_MESSAGE);
    else if (isViewer) showError(SHARED_READ_ONLY_MESSAGE);
    else action();
  };

  const openCollaborators = () => {
    if (!canManage) showError(MANAGERS_ONLY_MESSAGE);
    else if (isRestricted) showError(READ_ONLY_MESSAGE);
    else setDialog("manageCollaborators");
  };

  // NOTE: A restricted project comes without its key, so neither of the two below could finish.
  const completeRotation = () => {
    if (!pendingRotation) return;
    if (isRestricted) {
      showError(READ_ONLY_MESSAGE);
      return;
    }
    void (async () => {
      const done = await attemptTask("Completing pending key rotation...", () =>
        data.completePendingRotation(pendingRotation.id),
      );
      if (!done) return;
      showSuccess("Project key rotated");
      refetchProject();
      reloadProjectKey();
    })();
  };

  const openApproval = () => {
    if (waitingMembers.length === 0) return;
    if (isRestricted) showError(READ_ONLY_MESSAGE);
    else setDialog("approveMembers");
  };

  const approveMembers = () => {
    if (!pendingGrant) return;
    const count = waitingMembers.length;
    closeDialog();
    void (async () => {
      const done = await attemptTask("Encrypting the project key for new members...", () =>
        data.grantAccess(pendingGrant.keyVersion, waitingMembers),
      );
      if (!done) return;
      trackEvent("organization_members_approved", { count });
      showSuccess(`Gave access to ${count} member${count === 1 ? "" : "s"}`);
    })();
  };

  const openHistory = () => {
    if (selectedSecret) setDialog("secretHistory");
  };

  const startCreate = () =>
    whenWritable(() => {
      if (viewLevel === "environments") itemActions.startCreate("env");
      else if (viewLevel === "environment") itemActions.startCreate("folder");
    });

  const startRename = () =>
    whenWritable(() => {
      if (selectedItem?.type === "env" || selectedItem?.type === "folder") {
        itemActions.startRename({
          type: selectedItem.type,
          id: selectedItem.id,
          name: selectedItem.name,
        });
      }
    });

  const startDelete = () =>
    whenWritable(() => {
      if (selectedItem) {
        itemActions.startDelete({
          type: selectedItem.type,
          id: selectedItem.id,
          name: selectedItem.name,
        });
      }
    });

  // The policy of the environment or secret under the highlight. A folder has none, so there it
  // is the policy of the environment the list is in.
  const openPolicyEditor = () =>
    whenWritable(() => {
      const target: PolicyTarget | null =
        selectedItem?.type === "env" || selectedItem?.type === "secret"
          ? {
              type: selectedItem.type,
              id: selectedItem.id,
              name: selectedItem.name,
              rotateEveryDays: selectedItem.rotateEveryDays,
            }
          : !inSidebar && shownEnv
            ? { ...shownEnv, type: "env" }
            : null;
      if (target) policy.open(target);
    });

  const startEdit = () => {
    if (canEditValues) whenWritable(openEditor);
  };

  const startFilter = () => setFilter((current) => ({ query: current?.query ?? "", typing: true }));

  const commandContext = {
    viewLevel,
    selected: selectedItem,
    showSecrets,
    readOnly: isReadOnly,
    restricted: isRestricted,
    canManage,
    waitingMembers: waitingMembers.length,
    pendingRotation: pendingRotation !== null,
    reloadFailed,
  };

  const commands: Record<CommandId, () => void> = {
    open: openSelected,
    new: startCreate,
    rename: startRename,
    delete: startDelete,
    policy: openPolicyEditor,
    edit: startEdit,
    values: toggleSecrets,
    copy: () => copySecret(false),
    copyPair: () => copySecret(true),
    history: openHistory,
    agentRuns: () => setDialog("agentRuns"),
    usage: () => setDialog("usage"),
    collaborators: openCollaborators,
    approve: openApproval,
    rotateKey: completeRotation,
    theme: () => setDialog("theme"),
    dashboard: () => void openUrl(DASHBOARD_URL),
    back: goBack,
    quit: () => renderer.destroy(),
  };

  const isBusy = isProcessing || collaborators.isBusy || itemActions.isBusy || policy.isSaving;

  // One dialog at a time: what a hook asks for comes before what the screen opened itself. The
  // editor is the exception, because nothing may take the keys away from someone who is typing.
  // NOTE: A dialog is only mounted while it is open. Each one listens to the size of the
  // terminal, and with all of them mounted the renderer has more listeners than Node allows.
  const hookOverlay: Overlay | null = proNotice.visible
    ? "pro"
    : payment.checkoutUrl !== null
      ? "checkout"
      : payment.confirmationModal.visible
        ? "payment"
        : unlock.isPromptVisible
          ? "unlock"
          : itemActions.creatingItem
            ? "create"
            : itemActions.editingItem
              ? "rename"
              : policy.target
                ? "policy"
                : itemActions.confirmingDelete
                  ? "delete"
                  : null;
  const overlay: Overlay = dialog === "bulkImport" ? dialog : (hookOverlay ?? dialog);

  useKeyboard((key) => {
    // Every other dialog takes its own keys.
    if (overlay !== "none" && overlay !== "bulkImport" && overlay !== "approveMembers") return;
    if (isBusy || unlock.isVerifying) return;

    if (overlay === "bulkImport") {
      if (bulkImport.handleKey(key)) key.preventDefault();
      return;
    }

    if (overlay === "approveMembers") {
      if (key.name === "y") approveMembers();
      else if (key.name === "n" || key.name === "escape") closeDialog();
      return;
    }

    if (typing) {
      // The field has the letters; the arrows still move the highlight under it.
      if (key.name === "up") cursor.moveUp();
      else if (key.name === "down") cursor.moveDown();
      return;
    }

    if (pageLoading) {
      if (!isPlain(key)) return;
      if (BACK_KEYS.includes(key.name)) onLeave();
      else if (key.name === "q") commands.quit();
      return;
    }

    if ((key.ctrl && (key.name === "p" || key.name === "k")) || key.sequence === "?") {
      setDialog("palette");
      return;
    }

    // NOTE: ⌥i/⌥u only reach the app when the terminal sends Option as Meta, so "e" is the default.
    if ((key.name === "i" || key.name === "u") && key.meta) {
      startEdit();
      return;
    }

    if (!isPlain(key) && !ARROW_KEYS.includes(key.name)) return;

    if (key.sequence === "/") {
      startFilter();
    } else if (key.name === "g") {
      commands.dashboard();
    } else if (key.name === "escape" && filter) {
      setFilter(null);
    } else if (BACK_KEYS.includes(key.name)) {
      goBack();
    } else if (key.name === "k" || key.name === "up") {
      cursor.moveUp();
    } else if (key.name === "j" || key.name === "down") {
      cursor.moveDown();
    } else if (key.name === "return" || key.name === "l" || key.name === "right") {
      openSelected();
    } else if (key.name === "d") {
      startDelete();
    } else if (key.name === "n") {
      startCreate();
    } else if (key.name === "u") {
      startRename();
    } else if (key.name === "e") {
      startEdit();
    } else if (key.name === "c") {
      openCollaborators();
    } else if (key.name === "v") {
      toggleSecrets();
    } else if (key.name === "a") {
      openApproval();
    } else if (key.name === "t") {
      openHistory();
    } else if (key.name === "m") {
      commands.agentRuns();
    } else if (key.name === "w") {
      commands.usage();
    } else if (key.name === "y") {
      copySecret(key.shift);
    } else if (key.name === "r" && key.shift && pendingRotation) {
      completeRotation();
    } else if (key.name === "r") {
      openPolicyEditor();
    } else if (key.name === "q") {
      commands.quit();
    }
  });

  const breadcrumb = [displayName];
  if (!inSidebar && shownEnv) breadcrumb.push(shownEnv.name);
  if (viewLevel === "folder" && selectedFolder) breadcrumb.push(selectedFolder.name);

  const badge = STATUS_BADGES[projectStatus];
  const notice = projectNotice({
    width: bodyWidth,
    reloadFailed,
    status: projectStatus,
    isOwner: data.isOwner,
    canWrite,
    isViewer,
    inOrganization: !!project?.organizationId,
    waitingMembers: waitingMembers.length,
    pendingRotation: pendingRotation !== null,
    waitingDevices,
  });
  const hints = typing
    ? FILTER_HINTS
    : projectHints({ ...commandContext, busy: isBusy, filtered: filter !== null });

  const filterProps = (
    pane: PaneFilter | null,
    setPane: typeof setSideFilter,
    paneCursor: { reset: () => void },
  ) => ({
    filter: pane,
    covered: overlay !== "none",
    onFilterChange: (query: string) => {
      // Several changes can come before a render, so each one starts from the state now.
      setPane((now) => (now && now.query !== query ? { ...now, query } : now));
      // A new query starts at its best match. A field that mounts again reports the old one.
      if (pane?.query !== query) paneCursor.reset();
    },
    onFilterKeep: (query: string) => setPane(query ? { query, typing: false } : null),
    onFilterClear: () => setPane(null),
  });

  const keyWidth = keyColumnWidth(mainItems, mainWidth);
  const columns = rightColumns(mainItems, shownEnv?.rotateEveryDays);
  // A list that is longer than its pane gives a cell to its scroll thumb.
  const rowWidth = mainItems.length > listHeight ? mainWidth - 1 : mainWidth;

  const sidePane = (
    <Pane
      width={sideWidth}
      height={listHeight}
      label="Environments"
      count={String(environments.length)}
      focused={inSidebar}
      {...filterProps(sideFilter, setSideFilter, envCursor)}
      loading={pageLoading}
      skeletonRows={3}
      message={
        shownEnvs.length > 0
          ? null
          : noEnvironments({
              error: data.environmentsError,
              filtered: envItems.length > 0,
              readOnly: isReadOnly,
            })
      }
      items={shownEnvs}
      selectedIndex={
        inSidebar ? envCursor.index : shownEnvs.findIndex((item) => item.id === selectedEnvId)
      }
      offset={envCursor.offset}
      row={environmentRow}
      itemKey={(item) => item.id}
    />
  );

  // Without an environment there is nothing to show beside the list of them.
  const mainPane =
    shownEnvId !== null || pageLoading ? (
      <Pane
        width={mainWidth}
        height={listHeight}
        label={(viewLevel === "folder" ? selectedFolder?.name : shownEnv?.name) ?? ""}
        count={describeItems(allMainItems, mainLevel)}
        focused={!inSidebar}
        {...filterProps(mainFilter, setMainFilter, mainCursor)}
        loading={mainLoading}
        skeletonRows={6}
        message={
          mainItems.length > 0
            ? null
            : noItems({
                error: isEnvLoaded ? null : loadError,
                filtered: allMainItems.length > 0,
                readOnly: isReadOnly,
                level: mainLevel,
                focused: !inSidebar,
              })
        }
        items={mainItems}
        selectedIndex={inSidebar ? -1 : mainCursor.index}
        offset={inSidebar ? 0 : mainCursor.offset}
        row={(item) =>
          itemRow(item, {
            width: rowWidth,
            keyWidth,
            columns,
            display: revealed.display,
            environmentRotateEveryDays: shownEnv?.rotateEveryDays,
          })
        }
        itemKey={(item) => item.id}
      />
    ) : null;

  return (
    <>
      <Shell
        breadcrumb={breadcrumb}
        badges={badge ? [badge] : []}
        notice={notice}
        hints={hints}
        palette={!typing}
      >
        {wide ? (
          <>
            <box
              width={SIDEBAR_WIDTH}
              height={bodyHeight}
              flexDirection="column"
              paddingTop={1}
              backgroundColor={theme.panel}
            >
              {sidePane}
            </box>
            <box width={PANE_GAP} />
            <box width={mainWidth} height={bodyHeight} flexDirection="column" paddingTop={1}>
              {mainPane}
            </box>
          </>
        ) : (
          <box width={bodyWidth} height={bodyHeight} flexDirection="column" paddingTop={1}>
            {inSidebar ? sidePane : mainPane}
          </box>
        )}
      </Shell>

      {overlay === "palette" && (
        <DialogSelect
          title="Commands"
          options={projectCommands(commandContext)}
          onSelect={(option) => {
            closeDialog();
            commands[option.value]();
          }}
          onClose={closeDialog}
        />
      )}

      {overlay === "theme" && <ThemeDialog onClose={closeDialog} />}

      <ProjectDialogs
        open={ITEM_DIALOGS.find((kind) => kind === overlay) ?? null}
        itemActions={itemActions}
        policy={policy}
        unlock={unlock}
      />

      {dialog === "manageCollaborators" && (
        // NOTE: It stays mounted under a payment question, so its list keeps its place.
        <ManageCollaboratorsModal
          visible={overlay === "manageCollaborators"}
          projectName={displayName}
          collaborators={data.sharedUsers}
          hasRoles={!!project?.organizationId}
          onSetRole={(collab, role) => {
            void attemptTask(`Changing the role of ${collab.email}...`, () =>
              data.setShareRole(collab.id, role),
            ).then((changed) => {
              if (changed) showSuccess(`${collab.email} is now ${role}`);
            });
          }}
          onAdd={(email) => void collaborators.addCollaborator(email)}
          onRevoke={(collab) => void collaborators.revokeCollaborator(collab, false)}
          onRevokeWithRotation={(collab) => void collaborators.revokeCollaborator(collab, true)}
          onClose={closeDialog}
          pendingEmail={collaborators.pendingEmail}
          shareLimits={data.shareLimits}
        />
      )}

      {overlay === "approveMembers" && (
        <ApproveMembersModal visible projectName={displayName} members={waitingMembers} />
      )}

      {overlay === "secretHistory" && (
        <SecretHistoryModal
          visible
          secretId={selectedSecret?.id ?? null}
          secretKey={selectedSecret?.name ?? ""}
          showValues={showSecrets}
          isRestricted={isReadOnly}
          onRestored={() => {
            if (selectedEnvId) void loadEnvironment(selectedEnvId);
          }}
          onClose={closeDialog}
        />
      )}

      {overlay === "agentRuns" && project && (
        <AgentRunsModal projectId={project.id} onClose={closeDialog} />
      )}

      {overlay === "usage" && project && (
        <UsageModal projectId={project.id} onClose={closeDialog} />
      )}

      {overlay === "checkout" && (
        <CheckoutRedirectModal checkoutUrl={payment.checkoutUrl} onClose={payment.closeCheckout} />
      )}

      {overlay === "pro" && <ProWelcomeModal visible onClose={proNotice.dismiss} />}

      {overlay === "payment" && (
        <ConfirmPaymentModal
          visible
          type={payment.confirmationModal.type}
          itemName={payment.confirmationModal.itemName}
          message={payment.confirmationModal.message}
          onConfirm={collaborators.confirmPayment}
          onCancel={collaborators.cancelPayment}
        />
      )}

      {overlay === "bulkImport" && (
        <BulkImportModal
          visible
          editorRef={bulkImport.editorRef}
          initialContent={bulkImport.initialContent}
          content={bulkImport.content}
          format={bulkImport.format}
          validation={bulkImport.validation}
          collisions={bulkImport.collisions}
          hiddenCount={bulkImport.hiddenCount}
          onContentChange={bulkImport.syncContent}
        />
      )}
    </>
  );
}
