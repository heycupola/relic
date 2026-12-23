/** @jsxImportSource @opentui/react */
import { THEME_COLORS } from "../../utils/constants";
import { truncate } from "../../utils/ui";
import { Modal } from "../shared/Modal";

interface ApproveMembersModalProps {
  visible: boolean;
  projectName: string;
  members: Array<{ userId: string; email: string; name: string }>;
}

const MODAL_WIDTH = 65;
const INNER_WIDTH = MODAL_WIDTH - 4;
const MAX_VISIBLE = 8;

export function ApproveMembersModal({ visible, projectName, members }: ApproveMembersModalProps) {
  const hidden = members.length - MAX_VISIBLE;
  return (
    <Modal
      visible={visible}
      title={`Give access · ${truncate(projectName, INNER_WIDTH - 14)}`}
      width={MODAL_WIDTH}
      shortcuts={[
        { key: "y", description: "give access" },
        { key: "n", description: "not now" },
      ]}
    >
      <box flexDirection="column" gap={1}>
        <text fg={THEME_COLORS.textMuted}>
          These people will be able to decrypt the project's secrets.
        </text>
        <box flexDirection="column">
          {members.slice(0, MAX_VISIBLE).map((member) => (
            <box key={member.userId} height={1}>
              <text>
                <span fg={THEME_COLORS.text}>{truncate(member.email, 38)}</span>
                <span fg={THEME_COLORS.textMuted}> {truncate(member.name, 20)}</span>
              </text>
            </box>
          ))}
          {hidden > 0 && <text fg={THEME_COLORS.textMuted}>and {hidden} more</text>}
        </box>
      </box>
    </Modal>
  );
}
