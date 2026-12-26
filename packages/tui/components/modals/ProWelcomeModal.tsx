/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useTheme } from "../../theme/context";
import { Dialog, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { fitLines } from "./lines";

interface ProWelcomeModalProps {
  visible: boolean;
  onClose: () => void;
}

const WHAT_CHANGED = "You can add more projects and share them.";

/** Says once that the plan changed, after the payment came through. */
export function ProWelcomeModal({ visible, onClose }: ProWelcomeModalProps) {
  const theme = useTheme();
  const probe = useDialogLayout({ rows: 1 });
  const lines = wrapText(WHAT_CHANGED, probe.inner);
  const layout = useDialogLayout({ rows: lines.length });

  useKeyboard((key) => {
    if (visible && (key.name === "escape" || key.name === "return")) onClose();
  });

  if (!visible) return null;

  return (
    <Dialog title="Your plan is now Pro" layout={layout} hints={[{ key: "enter", label: "close" }]}>
      {fitLines(lines, layout.rows, layout.inner).map((line, index) => (
        <text key={index} fg={theme.text} wrapMode="none">
          {line}
        </text>
      ))}
    </Dialog>
  );
}
