# Relic logo

The mark is a Greek key, an ancient pattern named after the Meander river. One line turns inward and keeps what is at its centre.

| File in `apps/web/public`                    | Use                                          |
| -------------------------------------------- | -------------------------------------------- |
| `relic-logo-wordmark-dark.svg`, `-light.svg` | First choice: the mark with the word "relic" |
| `relic-logo-dark.svg`, `-light.svg`          | Square tile for avatars and app icons        |
| `icon.svg`                                   | Pixel-aligned drawing for 32 px and below    |

`dark` means near-black artwork (`#0E0E0E`) or a near-black tile. `light` means near-white (`#FAFAF9`).

- Keep one bar width of clear space on every side. That is 22% of the mark's height.
- The mark is at least 16 px high. The mark with the word is at least 20 px high.
- Use one colour. Do not add gradients, shadows, or 3D effects, and do not rotate or mirror the mark.
- The word is Geist Medium with -0.03em tracking, stored as outlines.

These places keep their own copy: `apps/docs/assets`, `apps/browser-extension/icons`, `apps/vscode-extension/images`, `RelicGlyphShape` in the desktop app, and the share card in `apps/og-worker`. Emails load `relic-logo-dark.png` from the website, `relic-logo-light.png` in dark mode, and `email-seam.png` for the strip of dots above the footer.
