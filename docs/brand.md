# Relic brand

One mark, one accent, one typeface family. If a layout works without an element, leave the element out.

## Logo

The mark is the lowercase `r` from the wordmark, scaled without redrawing. Its arm turns on a true quarter circle, the same curve as the shackle of the lock in our artwork.

| File in `apps/web/public` | Use |
| --- | --- |
| `relic-logo-wordmark-dark.svg`, `-light.svg` | First choice wherever the name fits |
| `relic-logo-dark.svg`, `-light.svg` | Square tile: avatars, app icons, 48 px and up |
| `icon.svg` | Heavier drawing for 16 to 32 px. Never enlarge it |
| `relic-mark-dark.svg`, `-light.svg` | The `r` without a tile |
| `relic-by-cupola-dark.svg`, `-light.svg` | Sign-offs that name the parent company |

`dark` and `light` name the artwork, not the background. For the tile, `dark` is a dark tile. For every other file, `dark` is dark ink for a light surface.

- Clear space: one stem width of the `r` times two, on every side.
- Minimum wordmark width: 56 px on screen, 15 mm in print.
- Colour: Ink or Bone only. The logo is never violet, outlined, rotated, or filled with a gradient.
- The halftone treatment is for artwork larger than 200 px. It never replaces the logo in navigation or icons.

## Colour

Tokens live in `packages/ui/src/styles/brand.css`.

| Name | Value | Use |
| --- | --- | --- |
| Ink | `#0A0A0A` | Dark ground, text on light. The same value as Cupola Ink |
| Paper | `#FFFFFF` | Light ground |
| Bone | `#FAFAF9` | Text and logo on Ink |
| Violet | `#6E56CF` | Primary accent. 5.4:1 on Paper; 3.7:1 on Ink, so not for small text there |
| Lilac | `#BAA7FF` | The accent for text on Ink, 9.5:1 |

A view is mostly Ink or Paper. Violet marks one thing: the action, the active state, or the artwork. Red belongs to Cupola and to destructive actions.

## Type

Geist for everything people read. Geist Mono for everything a machine reads: commands, keys, file names, and cipher glyphs.

| Role | Weight | Tracking | Line height |
| --- | --- | --- | --- |
| Display | 550 | -0.045em | 1.1 |
| Heading | 500 | -0.035em | 1.25 |
| Body | 400 | 0 | 1.75 for reading, 1.5 in the interface |

Sentence case everywhere. Write the product name as Relic in text; only the wordmark is lowercase.

## Artwork

Real objects (lock, keycap, book, layers) rendered as a violet halftone on a square grid. One object per view, lit from the top left. The ramp is in `apps/web/components/hero-art/graphics.ts`. Hairlines, 1 px in the border colour, frame the page and cross at the corners.

## Motion

- Enter: 450 ms, 6 px upward, `--brand-ease`.
- Theme and state changes: 180 ms.
- Decipher: glyphs from `0 1 * # +` resolve into halftone dots, then into the solid shape. It runs left to right over 1400 ms and then holds still. Use it for the logo and for artwork, not for text people need to read.
- With reduced motion, show the final frame.

## With Cupola

Relic leads and Cupola signs. The two logos share a frame only in the `relic-by-cupola` lockup. In video, hold the Relic wordmark on Ink for at least 1.5 s, cut on the beat to the Cupola logo, and hold it for at least 1.5 s. Do not morph one logo into the other or put violet and Signal red in the same frame. Cupola's own files and rules are at https://cupo.la/brand.
