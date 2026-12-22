---
"@repo/backend": minor
"@repo/cli": patch
---

Require a Pro plan on the project owner to enable protection on an environment. Turning protection off remains available on Free, and environments that are already protected stay enforced after a downgrade. Show the Pro upgrade prompt in `relic access protect` when the server returns `PROTECTED_ENVIRONMENT_PRO_REQUIRED`.
