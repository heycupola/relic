/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useUsage } from "../../hooks/useUsage";
import { useListNavigation } from "../../hooks/useListNavigation";
import { useTheme } from "../../theme/context";
import { formatHistoryTime } from "../../utils/history";
import {
  type UsageRow,
  usageAppName,
  usageNeedsAttention,
  usagePlaceLabel,
  usageStateLabel,
} from "../../utils/usage";
import { Dialog, DIALOG_WIDTH_LARGE, useDialogLayout } from "../ui/Dialog";
import { type RowContent, ScrollList, SkeletonRows } from "../ui/List";
import { clip } from "../ui/segments";

const MAX_VISIBLE = 10;
const STATE_WIDTH = 21;
const SEEN_WIDTH = 12;
const KEYS_WIDTH = 4;

interface UsageViewProps {
  rows: UsageRow[];
  note: string | null;
  isLoading: boolean;
  error: string | null;
  onClose: () => void;
}

/** The apps that read keys of this project, newest first. `relic usage` can also change them. */
export function UsageView({ rows, note, isLoading, error, onClose }: UsageViewProps) {
  const theme = useTheme();
  const layout = useDialogLayout({ width: DIALOG_WIDTH_LARGE, rows: 2 + MAX_VISIBLE });
  const listRows = Math.max(1, layout.rows - 2);
  const list = useListNavigation({ items: rows, pageSize: listRows });

  useKeyboard((key) => {
    if (key.name === "escape") onClose();
    else if (key.name === "k" || key.name === "up") list.moveUp();
    else if (key.name === "j" || key.name === "down") list.moveDown();
  });

  // A row has one cell of padding at each end.
  const room = Math.max(0, layout.inner - 2 - STATE_WIDTH - SEEN_WIDTH - KEYS_WIDTH);
  const nameWidth = Math.floor(room / 2);
  const placeWidth = room - nameWidth;

  const row = ({ app, keyCount }: UsageRow): RowContent => ({
    left: [
      { text: clip(usageAppName(app), nameWidth - 2).padEnd(nameWidth) },
      {
        text: clip([...new Set(app.places.map(usagePlaceLabel))].join(", "), placeWidth - 2).padEnd(
          placeWidth,
        ),
        tone: "muted",
      },
      {
        text: usageStateLabel(app).padEnd(STATE_WIDTH),
        tone: usageNeedsAttention(app) ? "warning" : undefined,
      },
      { text: formatHistoryTime(app.lastSeenAt).padEnd(SEEN_WIDTH), tone: "muted" },
      { text: String(keyCount).padStart(KEYS_WIDTH) },
    ],
  });

  const columns = [
    "App".padEnd(nameWidth),
    "Where".padEnd(placeWidth),
    "State".padEnd(STATE_WIDTH),
    "Last read".padEnd(SEEN_WIDTH),
    "Keys",
  ].join("");
  const isEmpty = !isLoading && rows.length === 0;

  return (
    <Dialog title="Usage" layout={layout}>
      {isEmpty ? (
        <box height={1} paddingLeft={1}>
          <text fg={error ? theme.error : theme.muted} wrapMode="none">
            {clip(error ?? "No app has read a key of this project yet.", layout.inner - 2)}
          </text>
        </box>
      ) : (
        <box height={1} paddingLeft={1}>
          <text fg={theme.muted} wrapMode="none">
            {clip(columns, layout.inner - 2)}
          </text>
        </box>
      )}
      {isLoading ? (
        <SkeletonRows rows={Math.min(4, listRows)} width={layout.inner} />
      ) : (
        !isEmpty && (
          <ScrollList
            items={rows}
            selectedIndex={list.selectedIndex}
            offset={list.scrollOffset}
            width={layout.inner}
            height={Math.min(rows.length, listRows)}
            row={row}
            itemKey={({ app }) => app.id}
          />
        )
      )}
      {note && (
        <box height={1} paddingLeft={1}>
          <text fg={theme.muted} wrapMode="none">
            {clip(note, layout.inner - 2)}
          </text>
        </box>
      )}
    </Dialog>
  );
}

export function UsageModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  return <UsageView {...useUsage(projectId)} onClose={onClose} />;
}
