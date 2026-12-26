/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";
import { Dialog, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { Row } from "../ui/List";
import { clip } from "../ui/segments";
import { QuestionKeys } from "./Question";

interface ApproveMembersModalProps {
  visible: boolean;
  projectName: string;
  members: Array<{ userId: string; email: string; name: string }>;
}

const MAX_VISIBLE = 8;
const WHAT_IT_DOES =
  "The project key is encrypted for each of them on this device. After that they can decrypt its secrets.";

/**
 * Asks before the members of an organization who wait for a project get its key. The page that
 * shows it answers the keys: `y` gives access, `n` and `esc` leave it for later.
 */
export function ApproveMembersModal({ visible, projectName, members }: ApproveMembersModalProps) {
  const theme = useTheme();
  const probe = useDialogLayout({ rows: 1, hints: false });
  const message = wrapText(WHAT_IT_DOES, probe.inner);
  const listed = Math.min(members.length, MAX_VISIBLE);
  const layout = useDialogLayout({
    // The message, a gap, the names with a line for the rest, a gap and the keys.
    rows: message.length + 1 + listed + (members.length > listed ? 1 : 0) + 2,
    hints: false,
  });

  if (!visible) return null;

  const people = members.length === 1 ? "1 member" : `${members.length} members`;
  // A short terminal keeps the names and the keys. What approving does is said whole or not at all.
  const says = layout.rows >= message.length + 1 + Math.min(listed, 2) + 2 ? message : [];
  const room = Math.max(0, layout.rows - (says.length > 0 ? says.length + 1 : 0) - 2);
  const count =
    members.length <= Math.min(MAX_VISIBLE, room)
      ? members.length
      : Math.max(0, Math.min(MAX_VISIBLE, room - 1));
  const names = members.slice(0, count);
  const more = members.length - count;

  return (
    <Dialog title={`Give ${people} access to ${clip(projectName, 24)}?`} layout={layout}>
      {says.map((line, index) => (
        <text key={index} fg={theme.muted} wrapMode="none">
          {line}
        </text>
      ))}
      {says.length > 0 && <box height={1} />}
      {names.map((member) => (
        <Row
          key={member.userId}
          width={layout.inner}
          left={[{ text: member.email }, { text: `  ${member.name}`, tone: "muted" }]}
        />
      ))}
      {more > 0 && (
        <box height={1} paddingLeft={1}>
          <text fg={theme.muted} wrapMode="none">
            and {more} more
          </text>
        </box>
      )}
      <box height={1} />
      <QuestionKeys
        width={layout.inner}
        keys={[
          { key: "y", label: "give access" },
          { key: "n", label: "not now" },
        ]}
      />
    </Dialog>
  );
}
