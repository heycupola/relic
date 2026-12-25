import type { Tone } from "../../theme/types";

/** A run of text in one role. Rows are made of these so a selected row can recolor them. */
export interface Seg {
  text: string;
  tone?: Tone;
  bold?: boolean;
}

export function cells(text: string): number {
  return Bun.stringWidth(text);
}

export function segsWidth(segs: readonly Seg[]): number {
  return segs.reduce((sum, seg) => sum + cells(seg.text), 0);
}

/** Cuts plain text to `max` cells and marks the cut. */
export function clip(text: string, max: number): string {
  if (max <= 0) return "";
  if (cells(text) <= max) return text;
  let kept = "";
  for (const character of text) {
    if (cells(kept + character) > max - 1) break;
    kept += character;
  }
  return `${kept}…`;
}

/** Cuts a row of segments to `max` cells. The cut falls in the segment that crosses the edge. */
export function clipSegs(segs: readonly Seg[], max: number): Seg[] {
  const kept: Seg[] = [];
  let room = Math.max(0, max);
  for (const seg of segs) {
    if (room <= 0) break;
    const size = cells(seg.text);
    if (size <= room) {
      kept.push(seg);
      room -= size;
    } else {
      kept.push({ ...seg, text: clip(seg.text, room) });
      room = 0;
    }
  }
  return kept;
}
