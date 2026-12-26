/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useEffect, useState } from "react";
import { useDots } from "../../hooks/useDots";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import { openUrl } from "../../utils/ui";
import { Dialog, DIALOG_WIDTH, DIALOG_WIDTH_LARGE, useDialogLayout } from "../ui/Dialog";
import { clip } from "../ui/segments";
import { linkRows } from "./lines";

type OpenStatus = "pending" | "opening" | "opened";

const AUTO_OPEN_DELAY = 1500;
// What it is doing, a gap, and where the link is for.
const ROWS_OVER_LINK = 3;

const OPEN_STATUS: Record<OpenStatus, string> = {
  pending: "Preparing checkout",
  opening: "Opening the browser",
  opened: "Waiting for payment",
};

interface CheckoutRedirectModalProps {
  checkoutUrl: string | null;
  onClose: () => void;
}

/** Sends the person to the checkout in their browser and waits there for the payment. */
export function CheckoutRedirectModal({ checkoutUrl, onClose }: CheckoutRedirectModalProps) {
  const theme = useTheme();
  const { isRunning } = useTaskQueue();
  const [status, setStatus] = useState<OpenStatus>("pending");
  const visible = checkoutUrl !== null;
  const dots = useDots(OPEN_STATUS[status], visible ? "running" : "off");

  // A cut link cannot be used, so one that is too long for the usual width gets the large one.
  const most = Number.MAX_SAFE_INTEGER;
  const usual = useDialogLayout({ rows: most });
  const large = useDialogLayout({ width: DIALOG_WIDTH_LARGE, rows: most });
  const rowsAt = (inner: number) =>
    ROWS_OVER_LINK + linkRows(checkoutUrl ?? "", inner, most).length;
  const fitsUsual = rowsAt(usual.inner) <= usual.rows;
  const layout = useDialogLayout({
    width: fitsUsual ? DIALOG_WIDTH : DIALOG_WIDTH_LARGE,
    rows: rowsAt(fitsUsual ? usual.inner : large.inner),
  });

  useEffect(() => {
    if (checkoutUrl && status === "pending") {
      const timer = setTimeout(() => {
        setStatus("opening");
        void openUrl(checkoutUrl).then(() => setStatus("opened"));
      }, AUTO_OPEN_DELAY);
      return () => clearTimeout(timer);
    }
  }, [checkoutUrl, status]);

  useEffect(() => {
    if (!visible) setStatus("pending");
  }, [visible]);

  useKeyboard((key) => {
    if (!checkoutUrl || isRunning) return;
    if (key.name === "escape") onClose();
    else if (key.name === "return") {
      void openUrl(checkoutUrl);
      setStatus("opened");
    }
  });

  if (!checkoutUrl) return null;

  // A short terminal shows as much of the link as it has rows for, or only what it is doing.
  const link = linkRows(checkoutUrl, layout.inner, layout.rows - ROWS_OVER_LINK);

  return (
    <Dialog
      title="Upgrade to Pro"
      layout={layout}
      hints={[{ key: "enter", label: "open link", disabled: isRunning }]}
    >
      <text wrapMode="none">
        <span fg={theme.accent}>{dots}</span>
        <span fg={theme.text}> {OPEN_STATUS[status]}</span>
      </text>
      {link.length > 0 && (
        <>
          <box height={1} />
          <text fg={theme.muted} wrapMode="none">
            {clip("If the page did not open, go to:", layout.inner)}
          </text>
          {link.map((row, index) => (
            <text key={index} fg={theme.text} wrapMode="none">
              {row}
            </text>
          ))}
        </>
      )}
    </Dialog>
  );
}
