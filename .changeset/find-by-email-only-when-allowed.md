---
"@repo/cli": minor
"@repo/backend": minor
"@repo/tui": patch
---

An account can be found by email only by people it already works with or has allowed. `relic member add`, `relic env share` and the collaborators screen of the terminal UI give one answer for an email without an account, an account without encryption keys and an account that hasn't allowed you.

Before you add a person or share an environment with them, they run `relic member allow <your email>`. Your email has to be verified. No step is needed for members of an organization you both belong to, for people who have access to a project you own, or for the owner of a project you have access to. In an organization's project, where only its members can be added, the answer says to invite the person instead. Shares that exist keep working.

`relic member allowed` lists the emails an account has allowed, and `relic member disallow <email>` removes one. All three have `--json`. `relic member allow` also says when your own account has no encryption keys yet.

The server enforces this, so an older CLI says that the person was not found when they haven't allowed you.
