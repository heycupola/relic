import type { ViewLevel } from "../../types/models";
import type { ProjectItem } from "../../utils/projectItems";
import type { SelectOption } from "../ui/DialogSelect";
import type { Hint } from "../ui/Hints";

export type CommandId =
  | "open"
  | "new"
  | "rename"
  | "delete"
  | "policy"
  | "edit"
  | "values"
  | "copy"
  | "copyPair"
  | "history"
  | "agentRuns"
  | "usage"
  | "collaborators"
  | "approve"
  | "rotateKey"
  | "theme"
  | "dashboard"
  | "back"
  | "quit";

/** Where the focus is and what this person may do, as the palette and the footer need it. */
export interface CommandContext {
  viewLevel: ViewLevel;
  /** The item under the highlight of the list that has the focus. */
  selected: ProjectItem | undefined;
  showSecrets: boolean;
  /** Restricted, archived, or shared as read-only: nothing can be changed. */
  readOnly: boolean;
  /** Restricted or archived. */
  restricted: boolean;
  canManage: boolean;
  waitingMembers: number;
  pendingRotation: boolean;
  /** The rows are from an earlier load, so they are not edited: saving would write them back. */
  reloadFailed: boolean;
}

type Command = SelectOption<CommandId>;

/** The commands of the project screen, for where the focus is. The key that does the same is at the right. */
export function projectCommands(context: CommandContext): Command[] {
  const { viewLevel, selected, readOnly, restricted, reloadFailed } = context;
  const commands: Command[] = [];
  const add = (group: string, value: CommandId, title: string, aside?: string, disabled = false) =>
    commands.push({ value, title, aside, group, disabled });

  if (viewLevel === "environments") {
    if (selected) add("Environments", "open", "Open environment", "enter");
    add("Environments", "new", "New environment", "n", readOnly);
    if (selected) {
      add("Environments", "rename", "Rename environment", "u", readOnly);
      add("Environments", "delete", "Delete environment", "d", readOnly);
      add("Environments", "policy", "Set rotation policy", "r", readOnly);
    }
  } else {
    add("Secrets", "edit", "Edit secrets", "e", readOnly || reloadFailed);
    add("Secrets", "values", context.showSecrets ? "Hide values" : "Show values", "v");
    if (selected?.type === "secret") {
      add("Secrets", "copy", "Copy value", "y");
      add("Secrets", "copyPair", "Copy as KEY=value", "Y");
      add("Secrets", "history", "Secret history", "t");
      add("Secrets", "policy", "Set rotation policy", "r", readOnly);
      add("Secrets", "delete", "Delete secret", "d", readOnly);
    }
    if (viewLevel === "environment") {
      if (selected?.type === "folder") add("Folders", "open", "Open folder", "enter");
      add("Folders", "new", "New folder", "n", readOnly);
      if (selected?.type === "folder") {
        add("Folders", "rename", "Rename folder", "u", readOnly);
        add("Folders", "delete", "Delete folder", "d", readOnly);
      }
    }
    if (selected?.type !== "secret") {
      add("Environment", "policy", "Set rotation policy", "r", readOnly);
    }
  }

  add("Project", "collaborators", "Manage collaborators", "c", restricted || !context.canManage);
  add("Project", "agentRuns", "Agent runs", "m");
  add("Project", "usage", "Usage", "w");
  if (context.waitingMembers > 0) {
    add("Project", "approve", "Approve waiting members", "a", restricted);
  }
  if (context.pendingRotation) {
    add("Project", "rotateKey", "Complete key rotation", "R", restricted);
  }

  add("Relic", "theme", "Switch theme");
  add("Relic", "dashboard", "Open dashboard", "g");
  add("Relic", "back", viewLevel === "environments" ? "Back to projects" : "Go back", "esc");
  add("Relic", "quit", "Quit", "q");
  return commands;
}

interface HintContext extends CommandContext {
  /** An action is running, so no key does anything for now. */
  busy: boolean;
  /** The focused list is narrowed by a filter that is no longer being typed. */
  filtered: boolean;
}

/** The few keys the footer lists for where the focus is. The palette has the rest. */
export function projectHints(context: HintContext): Hint[] {
  const { viewLevel, selected, readOnly, busy } = context;
  const hint = (key: string, label: string, disabled = false): Hint => ({
    key,
    label,
    disabled: busy || disabled,
  });
  const hints: Hint[] = [];

  if (context.filtered) hints.push(hint("esc", "clear filter"));

  if (viewLevel === "environments") {
    hints.push(hint("enter", "open", !selected), hint("n", "new", readOnly));
    hints.push(hint("u", "rename", readOnly || !selected));
    hints.push(hint("d", "delete", readOnly || !selected));
  } else {
    if (selected?.type === "folder") hints.push(hint("enter", "open"));
    hints.push(hint("e", "edit", readOnly || context.reloadFailed));
    hints.push(hint("v", context.showSecrets ? "hide values" : "show values"));
    if (selected?.type === "secret") {
      hints.push(hint("y", "copy"), hint("t", "history"));
    } else if (viewLevel === "environment") {
      hints.push(hint("n", "new", readOnly));
    }
  }

  if (!context.filtered) hints.push(hint("/", "filter"));
  return hints;
}

/** The keys while a filter is typed. */
export const FILTER_HINTS: Hint[] = [
  { key: "↑↓", label: "move" },
  { key: "enter", label: "keep" },
  { key: "esc", label: "clear" },
];
