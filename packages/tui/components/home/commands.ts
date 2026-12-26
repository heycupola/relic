import type { SelectOption } from "../ui/DialogSelect";

export type HomeCommand =
  | "open"
  | "new"
  | "rename"
  | "archive"
  | "theme"
  | "dashboard"
  | "password"
  | "logout"
  | "quit";

interface CommandState {
  /** A project is highlighted. */
  hasSelection: boolean;
  /** The highlighted project is yours to rename and archive. */
  canManage: boolean;
}

/** Everything the home screen can do, as the command palette lists it. */
export function homeCommands({
  hasSelection,
  canManage,
}: CommandState): SelectOption<HomeCommand>[] {
  return [
    { value: "open", title: "Open", aside: "enter", group: "Projects", disabled: !hasSelection },
    { value: "new", title: "New project", aside: "n", group: "Projects", keywords: "create add" },
    { value: "rename", title: "Rename", aside: "u", group: "Projects", disabled: !canManage },
    {
      value: "archive",
      title: "Archive",
      aside: "d",
      group: "Projects",
      disabled: !canManage,
      keywords: "delete remove",
    },
    { value: "theme", title: "Switch theme", group: "Relic", keywords: "colors dark light" },
    { value: "dashboard", title: "Open dashboard", aside: "g", group: "Relic", keywords: "web" },
    { value: "password", title: "Change password", aside: "p", group: "Relic" },
    { value: "logout", title: "Log out", aside: "ctrl+l", group: "Relic", keywords: "sign out" },
    { value: "quit", title: "Quit", aside: "q", group: "Relic", keywords: "exit" },
  ];
}
