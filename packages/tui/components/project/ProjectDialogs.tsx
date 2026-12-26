/** @jsxImportSource @opentui/react */
import type { useProjectItemActions } from "../../hooks/useProjectItemActions";
import type { useSessionUnlock } from "../../hooks/useSessionUnlock";
import { CHAR_LIMITS } from "../../utils/constants";
import { POLICY_INPUT_MAX_LENGTH } from "../../utils/rotation";
import { DialogConfirm } from "../ui/DialogConfirm";
import { DialogPrompt } from "../ui/DialogPrompt";
import { clip } from "../ui/segments";
import { policyProblem, type useRotationPolicy } from "./useRotationPolicy";

/** The dialogs this file draws. The screen decides which one, if any, is open. */
export const ITEM_DIALOGS = ["create", "rename", "policy", "delete", "unlock"] as const;
export type ItemDialog = (typeof ITEM_DIALOGS)[number];

// The backend refuses to delete an environment or a folder that still holds something.
const CONTAINER_NOTE = "It has to be empty first. The history of its secrets is deleted with it.";
const DELETE_NOTES = {
  env: CONTAINER_NOTE,
  folder: CONTAINER_NOTE,
  secret: "Anything that reads it from this environment loses it.",
} as const;

const NAME_LIMITS = { env: CHAR_LIMITS.envName, folder: CHAR_LIMITS.folderName } as const;
const NAME_EXAMPLES = { env: "e.g. production, staging", folder: "e.g. database, auth" } as const;
const KIND = { env: "environment", folder: "folder" } as const;

interface ProjectDialogsProps {
  open: ItemDialog | null;
  itemActions: ReturnType<typeof useProjectItemActions>;
  policy: ReturnType<typeof useRotationPolicy>;
  unlock: ReturnType<typeof useSessionUnlock>;
}

/** The questions the project screen asks: a name, a policy, a yes to a delete, the password. */
export function ProjectDialogs({ open, itemActions, policy, unlock }: ProjectDialogsProps) {
  const { creatingItem, editingItem, confirmingDelete } = itemActions;

  if (open === "create" && creatingItem) {
    return (
      <DialogPrompt
        title={`New ${KIND[creatingItem]}`}
        placeholder={NAME_EXAMPLES[creatingItem]}
        maxLength={NAME_LIMITS[creatingItem]}
        action="create"
        error={itemActions.error}
        busy={itemActions.isBusy}
        onChange={itemActions.clearError}
        onSubmit={(name) => void itemActions.createItem(name)}
        onClose={itemActions.cancel}
      />
    );
  }

  if (open === "rename" && editingItem) {
    return (
      <DialogPrompt
        title={`Rename ${KIND[editingItem.type]}`}
        initialValue={editingItem.name}
        maxLength={NAME_LIMITS[editingItem.type]}
        action="rename"
        error={itemActions.error}
        busy={itemActions.isBusy}
        onChange={itemActions.clearError}
        onSubmit={(name) => void itemActions.renameItem(name)}
        onClose={itemActions.cancel}
      />
    );
  }

  if (open === "policy" && policy.target) {
    const { target } = policy;
    return (
      <DialogPrompt
        title={`Rotation policy for ${clip(target.name, 30)}`}
        label="Days between rotations. 0 clears the policy."
        initialValue={target.rotateEveryDays ? String(target.rotateEveryDays) : ""}
        placeholder="90"
        maxLength={POLICY_INPUT_MAX_LENGTH}
        action="save"
        error={policy.error}
        validate={policyProblem}
        busy={policy.isSaving}
        onChange={policy.clearError}
        onSubmit={(value) => void policy.save(value)}
        onClose={policy.close}
      />
    );
  }

  if (open === "delete" && confirmingDelete) {
    return (
      <DialogConfirm
        title={
          confirmingDelete.type === "secret"
            ? `Delete ${clip(confirmingDelete.name, 40)}?`
            : `Delete "${clip(confirmingDelete.name, 38)}"?`
        }
        message={DELETE_NOTES[confirmingDelete.type]}
        action="delete"
        destructive
        onConfirm={() => void itemActions.deleteItem()}
        onClose={itemActions.cancel}
      />
    );
  }

  if (open === "unlock") {
    return (
      <DialogPrompt
        title="Enter your password"
        label="It decrypts the values on this device."
        placeholder="Password"
        masked
        action="unlock"
        error={unlock.error}
        busy={unlock.isVerifying}
        onSubmit={(password) => void unlock.verify(password)}
        onClose={unlock.cancel}
      />
    );
  }

  return null;
}
