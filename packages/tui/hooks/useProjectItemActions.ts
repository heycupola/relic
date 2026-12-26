import { extractErrorMessage } from "@repo/auth";
import { trackEvent } from "@repo/logger";
import { useRef, useState } from "react";
import { useTaskQueue } from "./useTaskQueue";

export type ContainerKind = "env" | "folder";
export type ItemKind = ContainerKind | "secret";

export interface ItemRef<T extends ItemKind = ItemKind> {
  type: T;
  id: string;
  name: string;
}

const LABELS: Record<ItemKind, string> = {
  env: "environment",
  folder: "folder",
  secret: "secret",
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface UseProjectItemActionsOptions {
  selectedEnvId: string | null;
  createEnvironment: (name: string) => Promise<unknown>;
  createFolder: (environmentId: string, name: string) => Promise<unknown>;
  updateEnvironment: (id: string, name: string) => Promise<unknown>;
  updateFolder: (id: string, name: string) => Promise<unknown>;
  deleteEnvironment: (id: string) => Promise<unknown>;
  deleteFolder: (id: string) => Promise<unknown>;
  deleteSecret: (id: string) => Promise<unknown>;
  onDeleted: (item: ItemRef) => void;
}

/**
 * Creating, renaming and deleting the environments, folders and secrets of a project. One of the
 * three is open at a time, as a dialog. A name that is refused keeps its dialog open with the
 * reason in it; a delete closes its question and reports in the toast.
 */
export function useProjectItemActions({
  selectedEnvId,
  createEnvironment,
  createFolder,
  updateEnvironment,
  updateFolder,
  deleteEnvironment,
  deleteFolder,
  deleteSecret,
  onDeleted,
}: UseProjectItemActionsOptions) {
  const { attemptTask, showProgress, showSuccess, cancelTask } = useTaskQueue();
  const [creatingItem, setCreatingItem] = useState<ContainerKind | null>(null);
  const [editingItem, setEditingItem] = useState<ItemRef<ContainerKind> | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<ItemRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  // NOTE: Two presses of enter can arrive before the state above is drawn again.
  const busyRef = useRef(false);

  const runBusy = async (fn: () => Promise<void>) => {
    busyRef.current = true;
    setIsBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  /** Runs a step under the toast. A failure comes back as its message, for the dialog that asked. */
  const save = async (
    message: string,
    done: string,
    step: () => Promise<unknown>,
  ): Promise<string | null> => {
    showProgress(message);
    try {
      await step();
    } catch (failure) {
      cancelTask();
      return extractErrorMessage(failure);
    }
    showSuccess(done);
    return null;
  };

  const startCreate = (kind: ContainerKind) => {
    setError(null);
    setCreatingItem(kind);
  };

  const startRename = (item: ItemRef<ContainerKind>) => {
    setError(null);
    setEditingItem(item);
  };

  const startDelete = (item: ItemRef) => setConfirmingDelete(item);

  /** Closes the open dialog, unless what it asked for is being saved. */
  const cancel = () => {
    if (busyRef.current) return;
    setCreatingItem(null);
    setEditingItem(null);
    setConfirmingDelete(null);
    setError(null);
  };

  const clearError = () => setError(null);

  const createItem = async (name: string) => {
    if (busyRef.current || !creatingItem) return;
    const label = LABELS[creatingItem];
    const environmentId = selectedEnvId;
    const create =
      creatingItem === "env"
        ? () => createEnvironment(name)
        : environmentId
          ? () => createFolder(environmentId, name)
          : null;
    if (!create) {
      setCreatingItem(null);
      return;
    }

    await runBusy(async () => {
      const failure = await save(
        `Creating ${label} "${name}"...`,
        `${capitalize(label)} "${name}" created`,
        create,
      );
      trackEvent(`${label}_created`, { success: failure === null });
      if (failure === null) setCreatingItem(null);
      else setError(failure);
    });
  };

  const renameItem = async (name: string) => {
    if (busyRef.current) return;
    if (!editingItem || name === editingItem.name) {
      setEditingItem(null);
      return;
    }
    const { type, id } = editingItem;
    const label = LABELS[type];
    await runBusy(async () => {
      const failure = await save(
        `Renaming ${label} to "${name}"...`,
        `${capitalize(label)} renamed to "${name}"`,
        () => (type === "env" ? updateEnvironment(id, name) : updateFolder(id, name)),
      );
      trackEvent(`${label}_renamed`, { success: failure === null });
      if (failure === null) setEditingItem(null);
      else setError(failure);
    });
  };

  const deleteItem = async () => {
    if (busyRef.current || !confirmingDelete) return;
    const item = confirmingDelete;
    const label = LABELS[item.type];
    const remove = { env: deleteEnvironment, folder: deleteFolder, secret: deleteSecret }[
      item.type
    ];
    setConfirmingDelete(null);
    await runBusy(async () => {
      const deleted = await attemptTask(`Deleting ${label} "${item.name}"...`, () =>
        remove(item.id),
      );
      trackEvent(`${label}_deleted`, { success: deleted });
      if (!deleted) return;
      showSuccess(`${capitalize(label)} "${item.name}" deleted`);
      onDeleted(item);
    });
  };

  return {
    creatingItem,
    editingItem,
    confirmingDelete,
    error,
    isBusy,
    startCreate,
    startRename,
    startDelete,
    cancel,
    clearError,
    createItem,
    renameItem,
    deleteItem,
  };
}
