/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import {
  approveDevice,
  extractErrorMessage,
  findPendingDevice,
  openWithThisDevice,
  type PendingDevice,
  requireKeys,
} from "@repo/auth";
import { createLogger, trackEvent } from "@repo/logger";
import { useRef, useState } from "react";
import { getProtectedApi } from "../../api";
import { usePresence } from "../../hooks/usePresence";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import { formatHistoryTime } from "../../utils/history";
import { fitLines } from "../modals/lines";
import { Question, questionLayout } from "../modals/Question";
import { Dialog, useDialogLayout } from "../ui/Dialog";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import { clip } from "../ui/segments";

const logger = createLogger("tui");

const ASK = "Type the code that the other device shows.";
const WARNING =
  "It gets your encryption key and can read all your secrets. Approve it only if you started this yourself just now. The name comes from the device and proves nothing.";
/** As many as the server lets wait. */
const MAX_DEVICES = 5;
const ERROR_ROWS = 2;

interface ApproveDeviceDialogProps {
  /** The devices that wait, live. */
  devices: readonly PendingDevice[];
  onClose: () => void;
}

/** Unlocks another device of this person, once they have typed the code that it shows. */
export function ApproveDeviceDialog({ devices, onClose }: ApproveDeviceDialogProps) {
  const theme = useTheme();
  const { showSuccess } = useTaskQueue();
  const requirePresence = usePresence();
  const layout = useDialogLayout({ rows: 3 + ERROR_ROWS + MAX_DEVICES });
  const code = useRef("");
  const [matched, setMatched] = useState<PendingDevice | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // A request that has run out, or was answered elsewhere, has nothing left to approve.
  const isWaiting = matched !== null && devices.some((device) => device.id === matched.id);
  const asking = isWaiting || isBusy ? matched : null;
  const gone = matched !== null && !asking;
  const current = Math.min(highlighted, Math.max(0, devices.length - 1));

  const run = async (work: () => Promise<void>) => {
    if (isBusy) return;
    setError(null);
    setIsBusy(true);
    try {
      await work();
    } catch (err) {
      logger.debug("Could not answer a device:", err);
      setMatched(null);
      setError(extractErrorMessage(err));
    } finally {
      setIsBusy(false);
    }
  };

  const find = () =>
    run(async () => {
      const { publicKey } = requireKeys(await getProtectedApi().getAccount());
      setMatched(await findPendingDevice([...devices], code.current, publicKey));
    });

  const approve = (device: PendingDevice) =>
    run(async () => {
      const api = getProtectedApi();
      const account = requireKeys(await api.getAccount());
      const privateKey = await openWithThisDevice(account);
      if (!privateKey) throw new Error("This device can no longer open your secrets.");
      requirePresence();
      // This checks the code against the key it encrypts for once more.
      await approveDevice(api.deviceLink, { account, privateKey, device, code: code.current });
      trackEvent("tui_device_approved");
      showSuccess(`"${clip(device.deviceName, 40)}" can open your secrets now`);
      onClose();
    });

  const deny = (device: PendingDevice) =>
    run(async () => {
      await getProtectedApi().denyDevice(device.id);
      showSuccess(`Denied "${clip(device.deviceName, 40)}"`);
      setMatched(null);
    });

  useKeyboard((key) => {
    if (isBusy) return;
    if (asking) {
      if (key.ctrl || key.meta) return;
      if (key.name === "y") void approve(asking);
      else if (key.name === "d") void deny(asking);
      else if (key.name === "n" || key.name === "escape") setMatched(null);
      return;
    }
    if (key.name === "up") setHighlighted(Math.max(0, current - 1));
    else if (key.name === "down") setHighlighted(Math.min(devices.length - 1, current + 1));
    else if (key.ctrl && key.name === "x") {
      const device = devices[current];
      if (device) void deny(device);
    }
  });

  if (asking) {
    const question = questionLayout(layout);
    return (
      <Dialog title={`Unlock "${clip(asking.deviceName, 40)}"?`} layout={question}>
        <Question
          message={WARNING}
          width={question.inner}
          rows={question.rows}
          keys={[
            { key: "y", label: isBusy ? "approving" : "approve" },
            { key: "d", label: "deny", destructive: true },
            { key: "n", label: "not now" },
          ]}
        />
      </Dialog>
    );
  }

  const problem = error ?? (gone ? "That request is no longer waiting." : null);
  return (
    <Dialog
      title="Approve a device"
      layout={layout}
      hints={[
        { key: "enter", label: "continue", disabled: isBusy || devices.length === 0 },
        ...(devices.length > 1 ? [{ key: "↑↓", label: "move" }] : []),
        ...(devices.length > 0 ? [{ key: "ctrl+x", label: "deny", disabled: isBusy }] : []),
      ]}
    >
      <text fg={theme.muted} wrapMode="none">
        {clip(ASK, layout.inner)}
      </text>
      <box height={1} />
      <Field
        width={layout.inner}
        placeholder="Code"
        initialValue={code.current}
        focused={!isBusy}
        resubmit
        onChange={(value) => {
          // The field says what it holds when it comes up too, and that must not hide an error.
          if (value === code.current) return;
          code.current = value;
          setError(null);
          setMatched(null);
        }}
        onSubmit={() => void find()}
        onCancel={onClose}
      />
      <box height={ERROR_ROWS} flexDirection="column">
        {problem &&
          fitLines(wrapText(problem, layout.inner), ERROR_ROWS, layout.inner).map((line, row) => (
            <text key={row} fg={theme.error} wrapMode="none">
              {line}
            </text>
          ))}
      </box>
      {devices.length === 0 ? (
        <text fg={theme.muted} wrapMode="none">
          {clip("No device is waiting. New requests show up here.", layout.inner)}
        </text>
      ) : (
        devices
          .slice(0, MAX_DEVICES)
          .map((device, index) => (
            <Row
              key={device.id}
              width={layout.inner}
              left={[{ text: device.deviceName }]}
              right={[{ text: formatHistoryTime(device.createdAt), tone: "muted" }]}
              selected={index === current}
              focused={false}
            />
          ))
      )}
    </Dialog>
  );
}
