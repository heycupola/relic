// Draws the loops of dots of the website into icons/. Run it after a change in dot-frames.ts:
// bun scripts/build-dots.ts
import { DOT_BOX, DOT_FRAMES, DOT_LEVELS, dotStrip } from "../../../packages/ui/src/lib/dot-frames";

for (const shape of ["lock", "atom"] as const) {
  const paths = dotStrip(shape).map((path, level) => {
    const { size, opacity } = DOT_LEVELS[level]!;
    return `<path d="${path}" stroke-width="${size}" opacity="${opacity}"/>`;
  });
  const width = DOT_BOX * DOT_FRAMES;
  await Bun.write(
    new URL(`../icons/dots-${shape}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${DOT_BOX}" viewBox="0 0 ${width} ${DOT_BOX}" fill="none" stroke="#000" stroke-linecap="round">${paths.join("")}</svg>\n`,
  );
}
