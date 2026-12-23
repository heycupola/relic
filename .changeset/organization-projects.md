---
"@repo/cli": minor
"@repo/tui": minor
"@repo/backend": minor
"@repo/crypto": minor
---

Add organization projects with viewer and editor roles, for organizations whose plan includes them.

- Invite members from the dashboard with an email link.
- Create a project in an organization with `relic project create --org`, or move one in with `relic project move`.
- Give new members access with `relic org approve`, from the TUI, or from the dashboard. Project keys are encrypted for them on your device.
- Change what someone can do with `relic member role` and `relic project access`.
- Finish waiting key rotations with `relic org rotate`.

Removing someone from an organization no longer revokes projects shared with them by people outside it.
