/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { trackEvent } from "@repo/logger";
import { useState } from "react";
import { useListNavigation } from "../../hooks/useListNavigation";
import { useSecretHistory } from "../../hooks/useSecretHistory";
import { useTaskQueue } from "../../hooks/useTaskQueue";
import { useTheme } from "../../theme/context";
import { formatHistoryTime, type HistoryListItem } from "../../utils/history";
import { Dialog, DIALOG_WIDTH_LARGE, useDialogLayout } from "../ui/Dialog";
import { type RowContent, ScrollList, SkeletonRows } from "../ui/List";
import { clip, type Seg } from "../ui/segments";
import { Question, questionLayout } from "./Question";

const MAX_VISIBLE = 8;
const MASK = "••••••••";

const VERSION_WIDTH = 9;
const CHANGE_WIDTH = 10;
const WHEN_WIDTH = 12;
const VALUE_MIN_WIDTH = 12;
const BY_MAX_WIDTH = 28;

interface SecretHistoryModalProps {
  visible: boolean;
  secretId: string | null;
  secretKey: string;
  showValues: boolean;
  isRestricted: boolean;
  onRestored: () => void;
  onClose: () => void;
}

interface SecretHistoryViewProps {
  secretKey: string;
  /** Values are drawn as dots unless the page behind shows values. */
  showValues: boolean;
  /** The project is read-only, so nothing can be restored. */
  isRestricted: boolean;
  /** How many versions are kept. Null until the history has loaded. */
  retentionLimit: number | null;
  items: HistoryListItem[];
  /** The decrypted value of each version. A version that could not be decrypted has none. */
  values: ReadonlyMap<number, string>;
  isLoading: boolean;
  error: string | null;
  /** Makes a version the current one. Resolves to whether it did. */
  onRestore: (version: number) => Promise<boolean>;
  onClose: () => void;
}

/** A value on one line: a line break in it would break the row. */
function oneLine(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, " ");
}

/** The versions of one secret, newest first, and the question before one is restored. */
export function SecretHistoryView({
  secretKey,
  showValues,
  isRestricted,
  retentionLimit,
  items,
  values,
  isLoading,
  error,
  onRestore,
  onClose,
}: SecretHistoryViewProps) {
  const theme = useTheme();
  const { isRunning } = useTaskQueue();
  const [confirmingVersion, setConfirmingVersion] = useState<number | null>(null);

  // The history arrives after the dialog opens, so the dialog has its full size from the start:
  // the sentence over the list, a gap, the column names and the list.
  const layout = useDialogLayout({ width: DIALOG_WIDTH_LARGE, rows: 3 + MAX_VISIBLE });
  // A short terminal gives the rows of the sentence over the list to the list.
  const showsKept = layout.rows >= 5;
  const listRows = Math.max(1, layout.rows - (showsKept ? 3 : 1));

  const list = useListNavigation({ items, pageSize: listRows });
  const selectedIndex = list.selectedIndex;

  useKeyboard((key) => {
    if (isRunning) return;

    if (confirmingVersion !== null) {
      if (key.name === "y") {
        const version = confirmingVersion;
        setConfirmingVersion(null);
        void onRestore(version).then((restored) => {
          if (restored) list.reset();
        });
      } else if (key.name === "n" || key.name === "escape") {
        setConfirmingVersion(null);
      }
      return;
    }

    if (key.name === "escape" || key.name === "h") {
      onClose();
    } else if (key.name === "k" || key.name === "up") {
      list.moveUp();
    } else if (key.name === "j" || key.name === "down") {
      list.moveDown();
    } else if ((key.name === "r" || key.name === "return") && !isRestricted) {
      const item = items[selectedIndex];
      if (item && !item.isCurrent) setConfirmingVersion(item.version);
    }
  });

  if (confirmingVersion !== null) {
    return (
      <Dialog
        title={`Restore ${secretKey} to v${confirmingVersion}?`}
        layout={questionLayout(layout)}
      >
        <Question
          width={layout.inner}
          rows={questionLayout(layout).rows}
          message="The value it replaces stays in the history."
          keys={[
            { key: "y", label: "restore" },
            { key: "n", label: "keep current" },
          ]}
        />
      </Dialog>
    );
  }

  const selected = items[selectedIndex];
  const canRestore = !!selected && !selected.isCurrent && !isRestricted && !isRunning;

  // A row has one cell of padding at each end.
  const room = Math.max(0, layout.inner - 2 - VERSION_WIDTH - CHANGE_WIDTH - WHEN_WIDTH);
  const byWidth = Math.max(6, Math.min(BY_MAX_WIDTH, room - VALUE_MIN_WIDTH - 2));
  const valueWidth = Math.max(0, room - byWidth - 2);

  const valueSeg = (item: HistoryListItem): Seg => {
    if (!showValues) return { text: MASK, tone: "dim" };
    const value = values.get(item.version);
    if (value === undefined) return { text: "unreadable", tone: "warning" };
    return { text: clip(oneLine(value), valueWidth) };
  };

  const row = (item: HistoryListItem): RowContent => ({
    left: [
      { text: `v${item.version}`.padEnd(VERSION_WIDTH) },
      { text: item.label.padEnd(CHANGE_WIDTH), tone: item.isCurrent ? "accent" : "muted" },
      { text: formatHistoryTime(item.changedAt).padEnd(WHEN_WIDTH), tone: "muted" },
      { text: clip(item.changedBy, byWidth).padEnd(byWidth + 2), tone: "muted" },
      valueSeg(item),
    ],
  });

  const columns = [
    "Version".padEnd(VERSION_WIDTH),
    "Change".padEnd(CHANGE_WIDTH),
    "When".padEnd(WHEN_WIDTH),
    "By".padEnd(byWidth + 2),
    "Value",
  ].join("");

  const waiting = isLoading && items.length === 0;
  const hasVersions = !waiting && !error && items.length > 1;

  return (
    <Dialog
      title={`History of ${secretKey}`}
      layout={layout}
      hints={[{ key: "r", label: "restore", disabled: !canRestore }]}
    >
      {showsKept && (
        <>
          <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1}>
            <text fg={theme.muted} wrapMode="none">
              {retentionLimit === null ? "" : `The last ${retentionLimit} versions are kept.`}
            </text>
            {isRestricted && (
              <text fg={theme.warning} wrapMode="none">
                read-only
              </text>
            )}
          </box>
          <box height={1} />
        </>
      )}
      {waiting || hasVersions ? (
        <>
          <box height={1} paddingLeft={1}>
            <text fg={theme.muted} wrapMode="none">
              {clip(columns, layout.inner - 2)}
            </text>
          </box>
          {waiting ? (
            <SkeletonRows rows={Math.min(4, listRows)} width={layout.inner} />
          ) : (
            <ScrollList
              items={items}
              selectedIndex={selectedIndex}
              offset={list.scrollOffset}
              width={layout.inner}
              height={listRows}
              row={row}
              itemKey={(item) => String(item.version)}
            />
          )}
        </>
      ) : (
        <box height={1} paddingLeft={1}>
          <text fg={error ? theme.error : theme.muted} wrapMode="none">
            {clip(
              error ?? "No earlier versions yet. History starts with the next change.",
              layout.inner - 2,
            )}
          </text>
        </box>
      )}
    </Dialog>
  );
}

export function SecretHistoryModal({
  visible,
  secretId,
  secretKey,
  showValues,
  isRestricted,
  onRestored,
  onClose,
}: SecretHistoryModalProps) {
  const { runTask, showSuccess } = useTaskQueue();
  const { history, items, values, isLoading, error, restore } = useSecretHistory(
    visible ? secretId : null,
  );

  const handleRestore = async (version: number) => {
    let restored = false;
    await runTask(`Restoring ${secretKey} to v${version}...`, async () => {
      await restore(version);
      restored = true;
    });
    trackEvent("secret_restored", { success: restored });
    if (restored) {
      showSuccess(`${secretKey} restored to v${version}`);
      onRestored();
    }
    return restored;
  };

  if (!visible) return null;

  return (
    <SecretHistoryView
      secretKey={secretKey}
      showValues={showValues}
      isRestricted={isRestricted}
      retentionLimit={history?.retentionLimit ?? null}
      items={items}
      values={values}
      isLoading={isLoading}
      error={error}
      onRestore={handleRestore}
      onClose={onClose}
    />
  );
}
