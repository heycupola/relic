# Relic brand

Relic is a seal in two halves. In ancient Greece two parties broke an object and each kept a piece; the pieces matching proved who they were. That token was called a *symbolon*. Relic works the same way: a secret opens only with the key that matches it. The break between the halves is an `r`.

## Logo

| File in `apps/web/public` | Use |
| --- | --- |
| `relic-lockup-dark.svg`, `-light.svg` | First choice: mark and wordmark together |
| `relic-mark-dark.svg`, `-light.svg` | The mark alone. Two closed paths, so each half can move |
| `relic-logo-wordmark-dark.svg`, `-light.svg` | The wordmark alone. Its `r` repeats the curve of the seam |
| `relic-logo-dark.svg`, `-light.svg` | Square tile for avatars and app icons |
| `icon.svg` | Wider seam, for 16 to 32 px. Do not enlarge it |
| `relic-by-cupola-dark.svg`, `-light.svg` | Sign-offs that name the parent company |
| `relic-seal.webp` | Rendered seal on a transparent ground |
| `relic-seal-hero.webp`, `-open.webp`, `-macro.webp` | Rendered scenes on Violet 950 |

`dark` and `light` name the artwork, not the background. For the tile, `dark` is a dark tile. For every other file, `dark` is dark artwork for a light surface.

- Clear space: a quarter of the mark's diameter on every side.
- Minimum mark size: 16 px. Minimum lockup width: 64 px.
- The flat logo is one colour: Violet 950, Violet 50, or white on Violet 500. Do not colour the halves separately or draw the seam in Ember.
- Glass, metal, and light exist only in the rendered seal.

## Colour

Tokens live in `packages/ui/src/styles/brand.css`. Even the near-black is violet, so dark and light surfaces belong together.

| Token | Value | Use |
| --- | --- | --- |
| `--violet-950` | `#07050D` | Dark ground, text on light |
| `--violet-900`, `-850`, `-800` | `#0E0C19`, `#171329`, `#241D43` | Raised surfaces on dark |
| `--violet-700`, `-600` | `#3A2A76`, `#5639B5` | Selected areas, pressed actions |
| `--violet-500` | `#7453E5` | Actions and focus. White text on it is 5.1:1 |
| `--violet-400` | `#9A82F5` | Focus rings and graphics on dark |
| `--violet-300` | `#BEADF9` | Accent text on dark, 10.2:1 |
| `--violet-200`, `-100` | `#DAD0FB`, `#EFE9FD` | Quiet fills on light |
| `--violet-50` | `#F8F5FD` | Light ground, with white surfaces on it |
| `--ember-300` to `--ember-500` | `#FBD094`, `#FFA141`, `#F37513` | A secret that is readable right now, and the light in the seam |
| `--ember-700` | `#9D4613` | The same meaning as text on light, 5.9:1 |

Violet 500 is 4.0:1 on Violet 950, so small accent text on dark uses Violet 300. Ember is never a button, a warning, or decoration. Red belongs to destructive actions and to Cupola.

## Type

| Role | Family | Weight | Tracking | Line height |
| --- | --- | --- | --- | --- |
| Display and headings | Mona Sans, width 112 | 480 | -0.035em | 1.05 to 1.1 |
| Text and interface | Geist | 400, 500 | 0 | 1.6 reading, 1.5 interface |
| Commands, key names, sealed values | Geist Mono | 400, 500 | 0 | 1.5 |

`apps/web/app/fonts/RelicDisplayVF.woff2` is a subset of Mona Sans fixed at width 112, with weights 400 to 600. The font's licence reserves the name "Mona", so the subset has its own name. It covers Latin, Turkish, and Vietnamese. Headings in other scripts fall back to Geist and then to the system font.

Use sentence case. Write the product name as Relic in text; only the wordmark is lowercase.

## Shape and material

- Radius: 10 px for controls, 16 px for cards, 28 px for large panels.
- Dark metal is the side Relic never sees. Violet glass is the user's side: the name shows through it, the value does not.
- The key light comes from the top left and is slightly warm. Violet light sits behind the glass. Ember comes only from the seam.
- One rendered object per view.

## Motion

| Token | Value | Use |
| --- | --- | --- |
| `--duration-seal`, `--ease-seal` | 1200 ms, `cubic-bezier(0.7, 0, 0.18, 1)` | The halves close and the light goes out |
| `--duration-enter`, `--ease-settle` | 600 ms, `cubic-bezier(0.22, 1, 0.36, 1)` | Content entering |
| `--duration-state` | 180 ms | Hover, tabs, theme |

Nothing bounces. With reduced motion, show the final frame.

## With Cupola

Relic leads and Cupola signs. The two logos share a frame only in the `relic-by-cupola` lockup. In video, the halves close, the Relic lockup holds for at least 1.5 s, and a hard cut goes to the Cupola logo for at least 1.5 s. Do not morph one logo into the other or put violet and Cupola's red in the same frame. Cupola's own files and rules are at https://cupo.la/brand.
