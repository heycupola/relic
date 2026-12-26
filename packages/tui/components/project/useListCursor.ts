import { useCallback, useEffect, useState } from "react";

interface Cursor {
  id: string | null;
  index: number;
}

function resolve(cursor: Cursor, items: readonly { id: string }[]): number {
  const found = cursor.id === null ? -1 : items.findIndex((item) => item.id === cursor.id);
  if (found >= 0) return found;
  return Math.max(0, Math.min(cursor.index, items.length - 1));
}

/**
 * The highlight of a list, kept on its item and not on its row: the list can be filtered, loaded
 * again or reordered and the highlight stays on what it was on. When that item is gone the
 * highlight stays at its row.
 */
export function useListCursor<T extends { id: string }>(items: readonly T[], pageSize: number) {
  const [cursor, setCursor] = useState<Cursor>({ id: null, index: 0 });
  const [offset, setOffset] = useState(0);

  const index = resolve(cursor, items);
  const rows = Math.max(1, pageSize);
  let top = Math.max(0, Math.min(offset, items.length - rows));
  if (index < top) top = index;
  if (index >= top + rows) top = index - rows + 1;

  useEffect(() => {
    if (top !== offset) setOffset(top);
  }, [top, offset]);

  // The cursor follows the item at its row, so the next change of the list starts from there.
  const idAtIndex = items[index]?.id ?? null;
  useEffect(() => {
    if (idAtIndex === null) return;
    setCursor((current) =>
      current.id === idAtIndex && current.index === index ? current : { id: idAtIndex, index },
    );
  }, [idAtIndex, index]);

  const move = useCallback(
    (by: number) =>
      setCursor((current) => {
        if (items.length === 0) return current;
        const next = (resolve(current, items) + by + items.length) % items.length;
        return { id: items[next]?.id ?? null, index: next };
      }),
    [items],
  );
  const moveUp = useCallback(() => move(-1), [move]);
  const moveDown = useCallback(() => move(1), [move]);

  /** Puts the highlight on an item that is, or is about to be, in the list. */
  const selectId = useCallback((id: string | null) => {
    setCursor((current) => ({ id, index: current.index }));
  }, []);

  const reset = useCallback(() => {
    setCursor({ id: null, index: 0 });
    setOffset(0);
  }, []);

  return { index, offset: top, item: items[index], moveUp, moveDown, selectId, reset };
}
