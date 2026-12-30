---
"@repo/cli": patch
---

`relic agent guard` stops more ways to print a secret file: `ls -A | xargs cat`, `xargs -a .env echo`, and `git stash show -p`, `git diff` and `git show` when they would print the changes of a `.env` or key file. Plain `ls -A`, `git stash list` and `git diff --stat` go on.
