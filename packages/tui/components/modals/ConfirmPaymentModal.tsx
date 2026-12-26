/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useDots } from "../../hooks/useDots";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import { PRICING } from "../../utils/constants";
import { Dialog, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { clip } from "../ui/segments";
import { fitLines } from "./lines";

export type PaymentConfirmationType = "collaborator" | "project";

interface ConfirmPaymentModalProps {
  visible: boolean;
  type: PaymentConfirmationType;
  itemName?: string;
  message?: string;
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const COPY: Record<PaymentConfirmationType, { title: string; unit: string; price: string }> = {
  collaborator: {
    title: "Add collaborator",
    unit: "collaborator",
    price: PRICING.collaboratorPrice,
  },
  project: { title: "Create project", unit: "project", price: PRICING.projectPrice },
};

const PROCESSING = "Processing payment";

/** Says what one more project or collaborator costs before it is charged. */
export function ConfirmPaymentModal({
  visible,
  type,
  itemName,
  message,
  isLoading,
  onConfirm,
  onCancel,
}: ConfirmPaymentModalProps) {
  const theme = useTheme();
  const { isRunning } = useTaskQueue();
  const locked = isLoading === true || isRunning;
  const dots = useDots(PROCESSING, visible && isLoading ? "running" : "off");

  const { title, unit, price } = COPY[type];
  const probe = useDialogLayout({ rows: 1 });
  // The backend knows the price that applies; the sentence here is for when it sends none.
  const cost = wrapText(message || `Adding another ${unit} costs ${price}.`, probe.inner);
  // The row that says a payment is on its way is kept for a caller that reports one.
  const reportsLoading = isLoading !== undefined;
  const layout = useDialogLayout({
    rows: (itemName ? 1 : 0) + cost.length + (reportsLoading ? 2 : 0),
  });

  useKeyboard((key) => {
    if (!visible || locked) return;
    if (key.name === "return") onConfirm();
    else if (key.name === "escape") onCancel();
  });

  if (!visible) return null;

  // On a short terminal the price comes first, then what it is for, then the row for a payment.
  const says = fitLines(cost, layout.rows, layout.inner);
  const showsItem = !!itemName && layout.rows > says.length;
  const left = layout.rows - says.length - (showsItem ? 1 : 0);

  return (
    <Dialog
      title={title}
      layout={layout}
      hints={[{ key: "enter", label: "confirm", disabled: locked }]}
    >
      {showsItem && (
        <text fg={theme.text} wrapMode="none">
          {clip(itemName ?? "", layout.inner)}
        </text>
      )}
      {says.map((line, index) => (
        <text key={index} fg={theme.muted} wrapMode="none">
          {line}
        </text>
      ))}
      {reportsLoading && left > 0 && (
        <>
          {left > 1 && <box height={1} />}
          <box height={1}>
            {isLoading && (
              <text wrapMode="none">
                <span fg={theme.accent}>{dots}</span>
                <span fg={theme.text}> {PROCESSING}</span>
              </text>
            )}
          </box>
        </>
      )}
    </Dialog>
  );
}
