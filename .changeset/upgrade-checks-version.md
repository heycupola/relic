---
"@repo/cli": patch
---

`relic upgrade` checks the installed version before it reports success. When the package manager leaves the old version in place, it says so and exits with code 1.
