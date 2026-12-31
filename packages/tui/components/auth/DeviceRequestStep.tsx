/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { type DeviceRequestStatus, useDeviceRequest } from "../../hooks/useDeviceRequest";
import { type DotState, useDots } from "../../hooks/useDots";
import { useTheme } from "../../theme/context";
import { DOT_CROSS } from "../../utils/dots";
import { openUrl } from "../../utils/ui";
import { fitLines, linkRows } from "../modals/lines";
import { wrapText } from "../ui/DialogConfirm";
import type { Hint } from "../ui/Hints";
import { clip } from "../ui/segments";
import { useAuthLayout } from "./AuthFrame";
import { AuthStep } from "./AuthStep";

const ABOUT =
  "Open the link where Relic already shows your secrets, and approve only if it shows this code. In another terminal, run relic device approve.";
const LINK_ROWS = 2;
const REASON_ROWS = 2;
// The code, the link, a gap, the state and its reason.
const ROWS = 1 + LINK_ROWS + 1 + 1 + REASON_ROWS;
// The drawing in front of the state and the space after it.
const STATE_INDENT = 4;

const STATES: Record<DeviceRequestStatus, { text: string; dots: DotState }> = {
  asking: { text: "Asking for a code", dots: "running" },
  waiting: { text: "Waiting for your other device", dots: "running" },
  approved: { text: "Approved", dots: "done" },
  denied: { text: "The request was denied", dots: "off" },
  expired: { text: "The code expired", dots: "off" },
  failed: { text: "Something went wrong", dots: "off" },
};

interface DeviceRequestStepProps {
  /** The dialog over the step has the keys. */
  disabled: boolean;
  onUnlocked: (saved: boolean) => void;
  onBack: () => void;
}

/** Gets the private key from another device of the person, which sees the same code. */
export function DeviceRequestStep({ disabled, onUnlocked, onBack }: DeviceRequestStepProps) {
  const theme = useTheme();
  const layout = useAuthLayout();
  const { width } = layout;
  const { status, reason, code, url, start } = useDeviceRequest({ onUnlocked });
  const failed = status === "denied" || status === "expired" || status === "failed";
  const state = STATES[status];
  const dots = useDots("waiting for the other device", state.dots);

  useKeyboard((key) => {
    if (disabled || status === "approved") return;
    if (key.name === "escape") onBack();
    else if (key.name === "return" && failed) void start();
    else if (key.name === "return" && url) void openUrl(url);
  });

  const hints: Hint[] = [
    failed
      ? { key: "enter", label: "new code" }
      : { key: "enter", label: "open link", disabled: !url },
    { key: "esc", label: "back" },
  ];

  return (
    <AuthStep
      layout={layout}
      title="Unlock with another device"
      about={ABOUT}
      rows={ROWS}
      hints={hints}
      busy={status === "approved"}
    >
      <box height={1}>
        {code && (
          <text wrapMode="none">
            <span fg={theme.muted}>Code </span>
            <span fg={theme.text}>
              <b>{code}</b>
            </span>
          </text>
        )}
      </box>
      <box height={LINK_ROWS} flexDirection="column">
        {url &&
          linkRows(url, width, LINK_ROWS).map((line) => (
            <text key={line} fg={theme.info} wrapMode="none">
              {line}
            </text>
          ))}
      </box>
      <box height={1} />
      <box height={1}>
        <text wrapMode="none">
          <span fg={failed ? theme.error : theme.accent}>{failed ? DOT_CROSS : dots}</span>
          <span fg={theme.text}> {clip(state.text, width - STATE_INDENT)}</span>
        </text>
      </box>
      <box height={REASON_ROWS} paddingLeft={STATE_INDENT} flexDirection="column">
        {reason &&
          fitLines(wrapText(reason, width - STATE_INDENT), REASON_ROWS, width - STATE_INDENT).map(
            (line, row) => (
              <text key={row} fg={theme.muted} wrapMode="none">
                {line}
              </text>
            ),
          )}
      </box>
    </AuthStep>
  );
}
