/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";
import type { Tone } from "../../theme/types";
import { wrapText } from "../ui/DialogConfirm";
import { Field } from "../ui/Field";
import { ListHead, type RowContent, ScrollList, SkeletonRows } from "../ui/List";

/** What a list is narrowed to. While it is typed the keys go to its field. */
export interface PaneFilter {
  query: string;
  typing: boolean;
}

const FILTER_MAX_LENGTH = 40;

interface PaneProps<T> {
  width: number;
  /** Rows of the list under the head. */
  height: number;
  label: string;
  count?: string;
  focused: boolean;
  filter: PaneFilter | null;
  /** A dialog is open over the pane and takes the keys. */
  covered: boolean;
  onFilterChange: (query: string) => void;
  /** Enter in the filter: the list keeps the filter and takes the keys again. */
  onFilterKeep: (query: string) => void;
  onFilterClear: () => void;
  /** The data of the list is on the way. */
  loading: boolean;
  skeletonRows?: number;
  /** One sentence in place of the rows: why the list is empty, or what went wrong. */
  message?: { text: string; tone: Tone } | null;
  items: readonly T[];
  /** -1 for a list that shows no highlight. */
  selectedIndex: number;
  offset: number;
  row: (item: T, index: number) => RowContent;
  itemKey: (item: T) => string;
}

/**
 * One list of the project screen with the line over it. The line is the head of the list, or the
 * filter while there is one, so the rows under it never move.
 */
export function Pane<T>({
  width,
  height,
  label,
  count,
  focused,
  filter,
  covered,
  onFilterChange,
  onFilterKeep,
  onFilterClear,
  loading,
  skeletonRows = 5,
  message,
  items,
  selectedIndex,
  offset,
  row,
  itemKey,
}: PaneProps<T>) {
  const theme = useTheme();
  const rows = Math.max(1, height);

  return (
    <box width={width} flexDirection="column">
      {filter ? (
        <Field
          width={width}
          prefix="/"
          placeholder="Filter"
          maxLength={FILTER_MAX_LENGTH}
          // A resize can mount the pane again while its list is filtered.
          initialValue={filter.query}
          focused={filter.typing && !covered}
          allowEmpty
          resubmit
          onChange={onFilterChange}
          onSubmit={onFilterKeep}
          onCancel={onFilterClear}
        />
      ) : (
        <ListHead
          label={label}
          count={loading ? undefined : count}
          width={width}
          focused={focused}
        />
      )}
      {loading ? (
        <SkeletonRows rows={Math.min(skeletonRows, rows)} width={width} />
      ) : message ? (
        <box width={width} height={rows} flexDirection="column" paddingLeft={1} paddingRight={1}>
          {wrapText(message.text, Math.max(1, width - 2))
            .slice(0, rows)
            .map((line, index) => (
              <text key={index} fg={theme[message.tone]} wrapMode="none">
                {line}
              </text>
            ))}
        </box>
      ) : (
        <ScrollList
          items={items}
          selectedIndex={selectedIndex}
          offset={offset}
          width={width}
          height={rows}
          focused={focused}
          row={row}
          itemKey={itemKey}
        />
      )}
    </box>
  );
}
