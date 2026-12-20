// Artwork and pointer coordinates share the same viewBox at every screen size.
export const WIDTH = 460;
export const HEIGHT = 420;

export type Frame = {
  time: number;
  font: string;
  pointer: { x: number; y: number; strength: number };
};

export type Draw = (context: CanvasRenderingContext2D, frame: Frame) => void;

const ink = [
  "#342753",
  "#483575",
  "#5e43aa",
  "#7556d4",
  "#8a6feb",
  "#a18afb",
  "#b6a4ff",
  "#cbbdff",
  "#dcd3ff",
  "#eeeaff",
  "#fbfaff",
];

export function clamp(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function tone(light: number) {
  return ink[Math.round(clamp(light) * (ink.length - 1))]!;
}

export function noise(index: number) {
  const n = Math.sin(index * 78.233 + 4.71) * 43758.5453;
  return n - Math.floor(n);
}

export function glyph(seed: number, time: number) {
  const chars = "01*#10+*01#";
  return chars.charAt(Math.floor(seed * 577 + time * (1.4 + seed * 2)) % chars.length);
}

export function sample(image: CanvasImageSource, columns: number, rows: number) {
  const surface = document.createElement("canvas");
  surface.width = columns;
  surface.height = rows;
  const ctx = surface.getContext("2d");
  if (!ctx) throw new Error("Canvas sampling is unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, columns, rows);
  return ctx.getImageData(0, 0, columns, rows).data;
}
