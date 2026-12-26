import { countOf, type ProjectItem, type SecretItem } from "../../utils/projectItems";
import { formatPolicyLabel, getSecretRotationBadge } from "../../utils/rotation";
import type { RowContent } from "../ui/List";
import { cells, clip, type Seg, segsWidth } from "../ui/segments";

/** What stands in for a value that is not shown. */
export const MASKED_VALUE = "••••••••";
/** A value that was asked for and could not be decrypted. */
const MISSING_VALUE = "…";
/** Cells between the column of keys and the column of values. */
const KEY_GAP = 3;
const MIN_KEY_WIDTH = 12;
const AGE_WIDTH = 4;

/**
 * How secret values are drawn. "masked" hides them and "shown" draws the decrypted ones.
 * "revealing" is the moment between the two: values that are there are drawn, and the mask stays
 * on the ones still being decrypted, so a row changes once.
 */
export type ValueDisplay = "masked" | "revealing" | "shown";

/**
 * The width of the column of keys: the longest key of the list, and at most a little under half
 * of the row, so a value always keeps room.
 */
export function keyColumnWidth(items: readonly ProjectItem[], rowWidth: number): number {
  const longest = items.reduce(
    (width, item) => (item.type === "secret" ? Math.max(width, cells(item.name)) : width),
    0,
  );
  const most = Math.max(MIN_KEY_WIDTH, Math.floor((rowWidth - 2) * 0.45));
  return Math.min(longest, most);
}

/** The mark of a rotation policy. It tells "every 30 days" from the age of a value, "30d". */
const POLICY_MARK = "↻";

export function environmentRow(item: ProjectItem): RowContent {
  const policy = item.type === "env" ? formatPolicyLabel(item.rotateEveryDays) : null;
  return {
    left: [{ text: item.name }],
    right: policy ? [{ text: `${POLICY_MARK} ${policy}`, tone: "muted" }] : [],
  };
}

/** The widths of what stands at the right of the secrets of one list. */
export interface RightColumns {
  /** "overdue" or "due soon". No width when no secret of the list has one. */
  label: number;
  age: number;
}

function columnsOf(badge: ReturnType<typeof getSecretRotationBadge>): RightColumns {
  return {
    label: badge?.label ? cells(badge.label) : 0,
    age: badge ? Math.max(AGE_WIDTH, cells(badge.text)) : 0,
  };
}

/**
 * The columns at the right of a list of secrets. A label keeps its column in every row once one
 * secret has it, so the types before it stand under each other and values get the same room.
 */
export function rightColumns(
  items: readonly ProjectItem[],
  environmentRotateEveryDays?: number,
  now?: number,
): RightColumns {
  const columns: RightColumns = { label: 0, age: 0 };
  for (const item of items) {
    if (item.type !== "secret") continue;
    const own = columnsOf(getSecretRotationBadge(item, environmentRotateEveryDays, now));
    columns.label = Math.max(columns.label, own.label);
    columns.age = Math.max(columns.age, own.age);
  }
  return columns;
}

/** The cells a row keeps for its key and value beside what stands at its right. */
function leftRoom(width: number, right: readonly Seg[]): number {
  const rightWidth = segsWidth(right);
  // The row's own padding, and the gap before its right side.
  return Math.max(0, width - 2 - (rightWidth > 0 ? rightWidth + 2 : 0));
}

function valueSeg(item: SecretItem, display: ValueDisplay, room: number): Seg {
  const hidden = display === "masked" || (display === "revealing" && item.value === null);
  // A mask is not text that was cut off, so a short one ends without an ellipsis.
  if (hidden) return { text: MASKED_VALUE.slice(0, Math.max(0, room)), tone: "dim" };
  if (item.value === null) return { text: MISSING_VALUE, tone: "dim" };
  return { text: item.value.replace(/\r?\n/g, "↵"), tone: "muted" };
}

interface ItemRowOptions {
  /** The width of the row: that of its list, less the scroll thumb where there is one. */
  width: number;
  keyWidth: number;
  display: ValueDisplay;
  /** From `rightColumns` for the whole list. Left out, the row stands for itself. */
  columns?: RightColumns;
  environmentRotateEveryDays?: number;
  now?: number;
}

/** A folder or a secret as one line of the main list. */
export function itemRow(item: ProjectItem, options: ItemRowOptions): RowContent {
  if (item.type !== "secret") {
    return {
      left: [{ text: item.type === "folder" ? `${item.name}/` : item.name }],
      right:
        item.type === "folder"
          ? [{ text: countOf(item.secretCount, "secret"), tone: "muted" }]
          : [],
    };
  }

  const key = clip(item.name, options.keyWidth);
  const name = key + " ".repeat(Math.max(0, options.keyWidth - cells(key)) + KEY_GAP);
  const badge = getSecretRotationBadge(item, options.environmentRotateEveryDays, options.now);

  const columns = options.columns ?? columnsOf(badge);

  let right: Seg[] = [];
  if (columns.label > 0) {
    const label = (badge?.label ?? "").padStart(columns.label);
    right.push({ text: `${label}  `, tone: badge?.tone ?? "muted" });
  }
  if (columns.age > 0) {
    right.push({ text: (badge?.text ?? "").padStart(columns.age), tone: "muted" });
  }
  // The type is the first to go where the key and a whole mask would not fit beside it.
  if (item.secretType !== "string") {
    const withType: Seg[] = [{ text: `${item.secretType}   `, tone: "dim" }, ...right];
    if (leftRoom(options.width, withType) >= cells(name) + cells(MASKED_VALUE)) right = withType;
  }

  const valueRoom = leftRoom(options.width, right) - cells(name);
  return { left: [{ text: name }, valueSeg(item, options.display, valueRoom)], right };
}
