---
"@repo/cli": minor
---

Two new settings for an `[[agent.commands]]` entry in `relic.toml`. `lease = "15m"` gives the command a temporary PostgreSQL role instead of the project's password, and drops it when the command ends. `output = "redacted-tail"` returns the last lines of a failed command without the values Relic knows. The approval prompt shows both. Older CLI versions refuse a policy with these fields, so update everyone in the project first. Database leases, also from the personal vault, now work on PostgreSQL 16 and later without a superuser when there is one group role to grant.
