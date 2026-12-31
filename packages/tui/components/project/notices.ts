import { extractErrorMessage } from "@repo/auth";
import type { Tone } from "../../theme/types";
import type { ProjectStatus, ViewLevel } from "../../types/models";
import { cells } from "../ui/segments";

export interface ProjectNotice {
  text: string;
  tone: Tone;
}

interface NoticeContext {
  /** The rows on the screen are from an earlier load, because the last one failed. */
  reloadFailed: boolean;
  /** The cells of the line. Left out, the line is taken to be long enough. */
  width?: number;
  status: ProjectStatus;
  isOwner: boolean;
  /** The person's plan lets them write. */
  canWrite: boolean;
  /** The project is shared with this person as read-only. */
  isViewer: boolean;
  inOrganization: boolean;
  waitingMembers: number;
  pendingRotation: boolean;
  /** Devices of this person that wait to be unlocked by this one. */
  waitingDevices?: number;
}

/**
 * The one line under the header: what stops this person here, or what waits for them. Rows that
 * may be old come before everything else, and then a device, which waits only for minutes. After
 * that what they can act on comes first, and a project that is read-only for everyone says only
 * that.
 */
export function projectNotice(context: NoticeContext): ProjectNotice | null {
  if (context.reloadFailed) {
    return {
      text: "Could not load the latest secrets. Open the environment again to retry.",
      tone: "error",
    };
  }
  if (context.waitingDevices) {
    return {
      text: "A device is waiting for your approval. Answer it on the home screen.",
      tone: "info",
    };
  }
  if (context.status === "archived") {
    return { text: "This project is archived and read-only.", tone: "warning" };
  }
  if (context.status === "restricted") {
    const text = !context.isOwner
      ? "Restricted by the owner's plan. Values are read-only."
      : context.canWrite
        ? "Restricted: over the Free plan limit. Upgrade to Pro to edit."
        : "Read-only: no active plan. Get Pro to edit.";
    return { text, tone: "warning" };
  }

  const waiting: string[] = [];
  if (context.pendingRotation) {
    waiting.push("A key rotation is pending. Press R to complete it.");
  }
  if (context.waitingMembers > 0) {
    waiting.push(
      context.waitingMembers === 1
        ? "1 member is waiting for access. Press a to approve them."
        : `${context.waitingMembers} members are waiting for access. Press a to approve them.`,
    );
  }
  if (waiting.length > 0) {
    const all = waiting.join("  ");
    // Where both do not fit, the second shows once the first is done. A cut one says nothing.
    const fits = context.width === undefined || cells(all) <= context.width;
    return { text: fits ? all : waiting[0]!, tone: "warning" };
  }

  if (context.isViewer) {
    return {
      text: context.inOrganization
        ? "Read-only. Ask an organization admin for the editor role."
        : "Read-only. Only the owner can change this project.",
      tone: "muted",
    };
  }
  return null;
}

/** The sentence in place of the environments when there is none to list. */
export function noEnvironments(state: {
  error: Error | null;
  /** There are environments, and the filter leaves none of them. */
  filtered: boolean;
  readOnly: boolean;
}): ProjectNotice {
  if (state.error) {
    return {
      text: `Couldn't load environments: ${extractErrorMessage(state.error)}`,
      tone: "error",
    };
  }
  if (state.filtered) return { text: "No matches.", tone: "muted" };
  return {
    text: state.readOnly ? "No environments." : "No environments yet. Press n to create one.",
    tone: "muted",
  };
}

/** The sentence in place of the folders and secrets when there is none to list. */
export function noItems(state: {
  error: Error | null;
  filtered: boolean;
  readOnly: boolean;
  level: ViewLevel;
  /** The list has the focus, so the key that fills it works. */
  focused: boolean;
}): ProjectNotice {
  if (state.error) {
    return {
      text: `Couldn't load this environment: ${extractErrorMessage(state.error)}`,
      tone: "error",
    };
  }
  if (state.filtered) return { text: "No matches.", tone: "muted" };
  if (state.readOnly) return { text: "No secrets.", tone: "muted" };
  if (state.level === "folder") {
    return { text: "No secrets yet. Press e to add secrets.", tone: "muted" };
  }
  return {
    text: state.focused
      ? "No folders or secrets yet. Press e to add secrets."
      : "No folders or secrets yet.",
    tone: "muted",
  };
}
