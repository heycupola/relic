/** @jsxImportSource @opentui/react */
import { useKeyboard } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../../theme/context";
import { fuzzyFilter } from "../../utils/fuzzy";
import { Dialog, useDialogLayout } from "./Dialog";
import { Field } from "./Field";
import type { Hint } from "./Hints";
import { Row } from "./List";
import { clip, printable, type Seg } from "./segments";

export interface SelectOption<T = string> {
  value: T;
  title: string;
  /** Said after the title, in the muted color. */
  description?: string;
  /** At the right edge: the key that does the same, or a state. */
  aside?: string;
  /** Options with the same group are listed under it. */
  group?: string;
  disabled?: boolean;
  /** More words the search finds this option by. */
  keywords?: string;
}

type Line<T> =
  | { kind: "option"; option: SelectOption<T>; index: number }
  | { kind: "group"; label: string }
  | { kind: "gap" };

function toLines<T>(options: readonly SelectOption<T>[], grouped: boolean): Line<T>[] {
  if (!grouped) return options.map((option, index) => ({ kind: "option", option, index }));
  const groups: string[] = [];
  for (const option of options) {
    const group = option.group ?? "";
    if (!groups.includes(group)) groups.push(group);
  }
  const lines: Line<T>[] = [];
  let index = 0;
  for (const group of groups) {
    if (lines.length > 0) lines.push({ kind: "gap" });
    if (group) lines.push({ kind: "group", label: group });
    for (const option of options) {
      if ((option.group ?? "") !== group) continue;
      lines.push({ kind: "option", option, index });
      index += 1;
    }
  }
  return lines;
}

/** Options in the order `toLines` lists them, so an index means the same in both. */
function inGroupOrder<T>(options: readonly SelectOption<T>[]): SelectOption<T>[] {
  return toLines(options, true).flatMap((line) => (line.kind === "option" ? [line.option] : []));
}

/** The options a query leaves, best match first. Without one they stay in their order. */
function matching<T>(options: SelectOption<T>[], query: string): SelectOption<T>[] {
  if (!query.trim()) return options;
  return fuzzyFilter(options, query, (option) =>
    [option.title, option.keywords, option.group].filter(Boolean).join(" "),
  );
}

function step<T>(options: readonly SelectOption<T>[], from: number, by: number): number {
  if (options.length === 0) return 0;
  let next = from;
  for (let tries = 0; tries < options.length; tries += 1) {
    next = (next + by + options.length) % options.length;
    if (!options[next]?.disabled) return next;
  }
  return from;
}

interface DialogSelectProps<T> {
  title: string;
  options: readonly SelectOption<T>[];
  /** The option in use now, marked with a dot. */
  current?: T;
  /** Typing filters the options. Without it `j` and `k` move as well. */
  searchable?: boolean;
  placeholder?: string;
  width?: number;
  hints?: Hint[];
  /** Said in place of the list when nothing matches. */
  empty?: string;
  onSelect: (option: SelectOption<T>) => void;
  /** Called as the highlight moves, to show a choice before it is made. */
  onMove?: (option: SelectOption<T>) => void;
  onClose: () => void;
}

const DEFAULT_HINTS: Hint[] = [
  { key: "↑↓", label: "move" },
  { key: "enter", label: "select" },
];

/** A list to pick from, with a search field. The command palette and every picker are one. */
export function DialogSelect<T>({
  title,
  options,
  current,
  searchable = true,
  placeholder = "Search",
  width,
  hints = DEFAULT_HINTS,
  empty = "No results",
  onSelect,
  onMove,
  onClose,
}: DialogSelectProps<T>) {
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const filtering = query.trim().length > 0;

  const ordered = useMemo(() => inGroupOrder(options), [options]);
  const shown = useMemo(() => matching(ordered, query), [ordered, query]);
  const lines = useMemo(() => toLines(shown, !filtering), [shown, filtering]);
  // The dialog is as tall as its whole list needs, so filtering does not resize it.
  const fullLength = useMemo(() => toLines(ordered, true).length, [ordered]);
  const head = searchable ? 2 : 0;
  const layout = useDialogLayout({ width, rows: head + fullLength });
  const listRows = Math.max(1, layout.rows - head);

  /** Where the highlight starts: the option in use, and in a search the best match. */
  const startOf = (list: readonly SelectOption<T>[], search: string) => {
    if (current !== undefined && !search.trim()) {
      const inUse = list.findIndex((option) => option.value === current);
      if (inUse >= 0 && !list[inUse]?.disabled) return inUse;
    }
    return Math.max(
      0,
      list.findIndex((option) => !option.disabled),
    );
  };
  const [selected, setSelected] = useState(() => startOf(ordered, ""));
  const [offset, setOffset] = useState(0);

  // Several keys can arrive before React renders. Each one starts from here, not from what the
  // last render drew, so enter runs the option the keys before it led to.
  const latest = useRef({ query, selected });
  const highlight = (next: number) => {
    latest.current.selected = next;
    setSelected(next);
  };
  const search = (next: string) => {
    if (next === latest.current.query) return;
    latest.current.query = next;
    setQuery(next);
    highlight(startOf(matching(ordered, next), next));
  };
  const now = () => {
    const list = matching(ordered, latest.current.query);
    return { list, at: Math.min(latest.current.selected, Math.max(0, list.length - 1)) };
  };
  const choose = () => {
    const { list, at } = now();
    const option = list[at];
    if (option && !option.disabled) onSelect(option);
  };

  const index = Math.min(selected, Math.max(0, shown.length - 1));
  const selectedLine = lines.findIndex((line) => line.kind === "option" && line.index === index);

  useEffect(() => {
    setOffset((from) => {
      const last = Math.max(0, lines.length - listRows);
      let next = Math.min(from, last);
      // The heading over the first option of a group scrolls into view with it.
      const top = selectedLine > 0 && lines[selectedLine - 1]?.kind === "group" ? 1 : 0;
      if (selectedLine - top < next) next = Math.max(0, selectedLine - top);
      if (selectedLine >= next + listRows) next = selectedLine - listRows + 1;
      return next;
    });
  }, [selectedLine, lines, listRows]);

  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const highlighted = shown[index];
  const movedTo = useRef<SelectOption<T> | undefined>(undefined);
  useEffect(() => {
    if (!highlighted || movedTo.current === highlighted) return;
    const first = movedTo.current === undefined;
    movedTo.current = highlighted;
    // Opening the dialog is not a move.
    if (!first) onMoveRef.current?.(highlighted);
  }, [highlighted]);

  useKeyboard((key) => {
    if (key.name === "escape") {
      // The field reports escape itself when there is one.
      if (!searchable) onClose();
      return;
    }
    const letters = !searchable && !key.ctrl && !key.meta;
    if (key.name === "up" || (key.ctrl && key.name === "p") || (letters && key.name === "k")) {
      const { list, at } = now();
      highlight(step(list, at, -1));
    } else if (
      key.name === "down" ||
      (key.ctrl && key.name === "n") ||
      (letters && key.name === "j")
    ) {
      const { list, at } = now();
      highlight(step(list, at, 1));
    } else if (key.name === "pageup") {
      const { list, at } = now();
      highlight(step(list, Math.max(1, at - listRows + 1), -1));
    } else if (key.name === "pagedown") {
      const { list, at } = now();
      highlight(step(list, Math.min(list.length - 2, at + listRows - 1), 1));
    } else if (key.name === "return" && !searchable) {
      choose();
    }
  });

  const marks = current !== undefined;
  const visible = lines.slice(offset, offset + listRows);

  return (
    <Dialog title={title} layout={layout} hints={hints}>
      {searchable && (
        <>
          <Field
            width={layout.inner}
            placeholder={placeholder}
            maxLength={60}
            allowEmpty
            onChange={search}
            onSubmit={choose}
            onCancel={onClose}
            resubmit
          />
          <box height={1} />
        </>
      )}
      {shown.length === 0 ? (
        <box height={1} paddingLeft={1}>
          <text fg={theme.muted} wrapMode="none">
            {clip(empty, layout.inner - 1)}
          </text>
        </box>
      ) : (
        visible.map((line, row) => {
          if (line.kind === "gap") return <box key={`gap:${offset + row}`} height={1} />;
          if (line.kind === "group") {
            return (
              <box key={`group:${line.label}`} height={1} paddingLeft={1}>
                <text fg={theme.accent} wrapMode="none">
                  <b>{clip(line.label, layout.inner - 1)}</b>
                </text>
              </box>
            );
          }
          const { option } = line;
          const left: Seg[] = [];
          if (marks) left.push({ text: option.value === current ? "● " : "  ", tone: "accent" });
          left.push({ text: option.title });
          if (option.description) left.push({ text: `  ${option.description}`, tone: "muted" });
          return (
            <Row
              key={`option:${String(option.value)}`}
              width={layout.inner}
              left={left}
              right={option.aside ? [{ text: printable(option.aside), tone: "muted" }] : []}
              selected={line.index === index}
              disabled={option.disabled}
            />
          );
        })
      )}
    </Dialog>
  );
}
