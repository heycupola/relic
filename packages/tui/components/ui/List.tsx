/** @jsxImportSource @opentui/react */
import { useTheme } from "../../theme/context";
import type { Theme } from "../../theme/types";
import { cells, clip, clipSegs, type Seg, segsWidth } from "./segments";

export interface RowContent {
  left: Seg[];
  /** At the right edge. The left side is cut to make room for it, down to `MIN_LEFT` cells. */
  right?: Seg[];
  /** The whole row is drawn dim, for something that cannot be chosen. */
  disabled?: boolean;
}

/** Cells between the two sides of a line. */
export const SIDE_GAP = 2;
/** What the left side of a row keeps, or its own width when it is shorter. */
export const MIN_LEFT = 12;

/** The cells the right side of a row can take before the left side goes under its least width. */
export function rightRoom(width: number, leftWidth: number): number {
  return Math.max(0, width - 2 - SIDE_GAP - Math.min(MIN_LEFT, leftWidth));
}

interface RowProps extends RowContent {
  width: number;
  selected?: boolean;
  /** The list this row is in has the focus. */
  focused?: boolean;
}

function segColor(theme: Theme, seg: Seg, selected: boolean, focused: boolean, disabled: boolean) {
  if (selected && focused) return theme.selectionText;
  if (disabled) return theme.dim;
  return theme[seg.tone ?? "text"];
}

function SegText({
  segs,
  selected,
  focused,
  disabled,
}: {
  segs: Seg[];
  selected: boolean;
  focused: boolean;
  disabled: boolean;
}) {
  const theme = useTheme();
  return (
    <text wrapMode="none">
      {segs.map((seg, index) => (
        <span key={index} fg={segColor(theme, seg, selected, focused, disabled)}>
          {seg.bold ? <b>{seg.text}</b> : seg.text}
        </span>
      ))}
    </text>
  );
}

/**
 * One line of a list. The whole line is the selection: the brand color where the list has the
 * focus, a quiet fill where it does not.
 */
export function Row({
  left,
  right = [],
  width,
  selected = false,
  focused = true,
  disabled = false,
}: RowProps) {
  const theme = useTheme();
  const inner = Math.max(0, width - 2);
  const shownRight = clipSegs(right, rightRoom(width, segsWidth(left)));
  const rightWidth = segsWidth(shownRight);
  const leftRoom = Math.max(0, inner - (rightWidth > 0 ? rightWidth + SIDE_GAP : 0));
  const background = selected ? (focused ? theme.selection : theme.element) : undefined;

  return (
    <box
      width={width}
      height={1}
      flexDirection="row"
      justifyContent="space-between"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={background}
    >
      <SegText
        segs={clipSegs(left, leftRoom)}
        selected={selected}
        focused={focused}
        disabled={disabled}
      />
      {rightWidth > 0 && (
        <SegText segs={shownRight} selected={selected} focused={focused} disabled={disabled} />
      )}
    </box>
  );
}

/** The line over a list: what it lists and, at the right, how many. */
export function ListHead({
  label,
  count,
  width,
  focused = true,
}: {
  label: string;
  count?: string;
  width: number;
  /** The list under it has the focus. */
  focused?: boolean;
}) {
  const theme = useTheme();
  const inner = Math.max(0, width - 2);
  const shownCount = clip(count ?? "", inner);
  const labelRoom = inner - (shownCount ? cells(shownCount) + SIDE_GAP : 0);
  return (
    <box
      width={width}
      height={1}
      flexDirection="row"
      justifyContent="space-between"
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={focused ? theme.text : theme.muted} wrapMode="none">
        <b>{clip(label, labelRoom)}</b>
      </text>
      {shownCount && (
        <text fg={theme.muted} wrapMode="none">
          {shownCount}
        </text>
      )}
    </box>
  );
}

interface ScrollListProps<T> {
  items: readonly T[];
  selectedIndex: number;
  /** Index of the first visible item. */
  offset: number;
  width: number;
  height: number;
  focused?: boolean;
  /** `width` is that of the row: the list's, less the thumb where there is one. */
  row: (item: T, index: number, width: number) => RowContent;
  itemKey: (item: T) => string;
}

/** The rows that fit, with a thumb at the right edge when there are more. */
export function ScrollList<T>({
  items,
  selectedIndex,
  offset,
  width,
  height,
  focused = true,
  row,
  itemKey,
}: ScrollListProps<T>) {
  const theme = useTheme();
  const overflows = items.length > height;
  const rowWidth = overflows ? width - 1 : width;
  const visible = items.slice(offset, offset + height);
  const thumbSize = overflows ? Math.max(1, Math.round((height * height) / items.length)) : 0;
  const thumbTop = overflows
    ? Math.round((offset / (items.length - height)) * (height - thumbSize))
    : 0;

  return (
    <box width={width} height={height} flexDirection="row">
      <box width={rowWidth} height={height} flexDirection="column">
        {visible.map((item, index) => (
          <Row
            key={itemKey(item)}
            {...row(item, offset + index, rowWidth)}
            width={rowWidth}
            selected={offset + index === selectedIndex}
            focused={focused}
          />
        ))}
      </box>
      {overflows && (
        <box width={1} height={height} flexDirection="column">
          <box height={thumbTop} />
          <box height={thumbSize} width={1} backgroundColor={theme.border} />
        </box>
      )}
    </box>
  );
}

const SKELETON_WIDTHS = [0.42, 0.58, 0.34, 0.5, 0.4, 0.62, 0.3, 0.46];

/** Lines shaped like a list, while its data is on the way. */
export function SkeletonRows({ rows, width }: { rows: number; width: number }) {
  const theme = useTheme();
  const inner = Math.max(0, width - 2);
  return (
    <box width={width} height={rows} flexDirection="column">
      {Array.from({ length: rows }, (_, index) => (
        <box key={index} height={1} paddingLeft={1}>
          <text fg={theme.border} wrapMode="none">
            {"━".repeat(
              Math.max(4, Math.round(inner * SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]!)),
            )}
          </text>
        </box>
      ))}
    </box>
  );
}
