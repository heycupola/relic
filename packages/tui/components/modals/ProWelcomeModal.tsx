/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { THEME_COLORS } from "../../utils/constants";
import { Modal } from "../shared/Modal";

interface ProWelcomeModalProps {
  visible: boolean;
  onClose: () => void;
}

export function ProWelcomeModal({ visible, onClose }: ProWelcomeModalProps) {
  useKeyboard((key) => {
    if (visible && (key.name === "escape" || key.name === "return")) onClose();
  });

  return (
    <Modal
      visible={visible}
      title="Your Pro plan is active"
      width={50}
      shortcuts={[{ key: "esc", description: "close" }]}
    >
      <text fg={THEME_COLORS.text}>You can add more projects and share them.</text>
    </Modal>
  );
}
