---
"@repo/cli": patch
---

`--stdin` reads a short file again. With `relic secrets set KEY --stdin < file`, `relic password change --stdin < file`, `relic vault add --stdin < file`, or a here-document in zsh, the released build read nothing from a file under 64 KiB. A pipe was not affected.
