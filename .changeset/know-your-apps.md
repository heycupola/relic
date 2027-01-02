---
"@repo/cli": minor
"@repo/tui": minor
"@repo/backend": minor
---

`relic usage` shows which apps read which keys, which keys nobody read for 60 days, and which apps went quiet. `relic usage retire` revokes the service accounts that only one app used and goes through the keys that only it read. The dashboard has the same under Usage in a project, and the terminal app lists the apps with `w`. Relic records key names per app and day, never values, commands, paths or output. `relic usage recording off` turns this off for an organization or an account.
