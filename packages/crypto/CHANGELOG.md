# @repo/crypto

## 0.2.0

### Minor Changes

- 15986a6: Add organization projects with viewer and editor roles, for organizations whose plan includes them.

  - Invite members from the dashboard with an email link.
  - Create a project in an organization with `relic project create --org`, or move one in with `relic project move`.
  - Give new members access with `relic org approve`, from the TUI, or from the dashboard. Project keys are encrypted for them on your device.
  - Change what someone can do with `relic member role` and `relic project access`.
  - Finish waiting key rotations with `relic org rotate`.

  Removing someone from an organization no longer revokes projects shared with them by people outside it.

## 0.1.0

### Minor Changes

- ff29c6d: Add scriptable `relic project`, `environment`, `folder`, `member`, `password`, and `secrets set/get/delete` commands; secret references; `relic rotate` for Stripe, AWS, and PostgreSQL; short-lived PostgreSQL leases with `relic run --db-lease`; `relic scan logs` and `relic scan github`; `relic browser install`; an MCP agent policy in `relic.toml`; Touch ID approvals through Relic Desktop; and protected environments with second-member grants and break-glass overrides.
