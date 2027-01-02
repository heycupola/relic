# @repo/backend

## 0.7.0

### Minor Changes

- 23ec278: `relic usage` shows which apps read which keys, which keys nobody read for 60 days, and which apps went quiet. `relic usage retire` revokes the service accounts that only one app used and goes through the keys that only it read. The dashboard has the same under Usage in a project, and the terminal app lists the apps with `w`. Relic records key names per app and day, never values, commands, paths or output. `relic usage recording off` turns this off for an organization or an account.
- 23ec278: `relic agent suggest` compares `[[agent.commands]]` with what coding agents asked for in the last 30 days and proposes a smaller policy as a diff. It changes nothing by itself. `relic policy check` finds out whether a change to `relic.toml` lets agents do more, with exit codes for CI. In GitHub Actions, `policy-check` shows the findings in the pull request, and `policy-reviewers` requires an approval.
- 23ec278: Losing your master password no longer has to mean losing your secrets. Create a recovery code with `relic recovery create`, in the terminal app or on the website, and keep it outside Relic. It opens your secrets and sets a new master password. `relic password reset` does the same on a device that still has your key. On a new device, `relic unlock --device` shows a code, and you approve it on a device or in a browser that is already unlocked. On the website, a passkey that supports it can unlock your secrets, and a new account can start with a passkey and a recovery code instead of a master password. Relic's server still can't open anything, so if you lose every way in, nobody can recover your secrets. Existing accounts have no recovery code until you create one.

### Patch Changes

- 23ec278: The server's reason reaches the client again when an environment or folder is missing, or when an export is refused. In production, `check-keys`, `relic check`, `relic run`, `relic export` and `relic history` got only "Server Error", because Convex drops the code of an error that crosses a nested call. This needs no CLI update.
- Updated dependencies [23ec278]
  - @repo/crypto@0.3.0

## 0.6.0

### Minor Changes

- 4d7a931: Relic now records what coding agents ask to run: the key names, the policy entry, the answer and the result, never the command or a value. `relic agent log` lists the runs, `m` opens them in the terminal app, and the dashboard shows them under Activity. The refusal of a command outside the agent policy no longer repeats the command.
- 869ac19: Emails have a new design, in light and dark, and Relic sends more of them. You get one when someone asks for access and when your own request is approved, denied or revoked, when an environment is shared with you, when you lose access to a project, an environment or an organization, when an invitation you sent is accepted, and when a project becomes yours or needs a new key because someone left. For your account's safety, a changed master password, an added or removed passkey, a terminal that signed in, a new API key and a new service account each send one. Reminders go out before a trial or a grace period ends, and before an API key or a service account expires. Admins hear when the Team plan starts or ends, the owner of an audit webhook when it stops answering, and a new account that has no master password after three days gets one reminder.

## 0.5.0

### Minor Changes

- 3b8a0b4: An account can be found by email only by people it already works with or has allowed. `relic member add`, `relic env share` and the collaborators screen of the terminal UI give one answer for an email without an account, an account without encryption keys and an account that hasn't allowed you.

  Before you add a person or share an environment with them, they run `relic member allow <your email>`. Your email has to be verified. No step is needed for members of an organization you both belong to, for people who have access to a project you own, or for the owner of a project you have access to. In an organization's project, where only its members can be added, the answer says to invite the person instead. Shares that exist keep working.

  `relic member allowed` lists the emails an account has allowed, and `relic member disallow <email>` removes one. All three have `--json`. `relic member allow` also says when your own account has no encryption keys yet.

  The server enforces this, so an older CLI says that the person was not found when they haven't allowed you.

## 0.4.1

### Patch Changes

- cc33b56: More `--json` results that an app can read without matching a sentence:

  - `relic access list --json` has `environmentId` and `folderId` in every request, and `relic access protect`, `unprotect`, `request` and `override` take `--environment-id` and `--folder-id` in place of the names.
  - The review of `relic access approve` names the approving account. If another account is signed in by the time of the approval, nothing is approved.
  - New error codes: `request_exists` (with `requestId`), `request_not_found` and `request_closed` for access requests, `user_not_found` and `already_member` for `relic member add`, `item_changed` for a vault item that changed elsewhere, and `limit_reached` (with `limit`) for the service accounts of a project. These cases had the code `failed` before. `relic member role`, `member remove` and `service-account revoke` answer `item_not_found` for someone or something that isn't there.
  - `relic vault link` without `--override` for a name that exists keeps `invalid_option` and adds `confirmation: "override"` and `confirmationMessage`.
  - `relic limits --json` has `serviceAccounts` with `used` and `limit`.
  - `relic service-account create` answers `no_keys` for an account without encryption keys, where it said `password_required`.
  - `relic access list --project` and `relic org approve --project` fail with `project_not_found` for a project that doesn't exist. Both printed an empty result before.

## 0.4.0

### Minor Changes

- 15986a6: Add organization projects with viewer and editor roles, for organizations whose plan includes them.

  - Invite members from the dashboard with an email link.
  - Create a project in an organization with `relic project create --org`, or move one in with `relic project move`.
  - Give new members access with `relic org approve`, from the TUI, or from the dashboard. Project keys are encrypted for them on your device.
  - Change what someone can do with `relic member role` and `relic project access`.
  - Finish waiting key rotations with `relic org rotate`.

  Removing someone from an organization no longer revokes projects shared with them by people outside it.

- 8e5ca7e: Show the plan name that the server reports in `relic whoami`, the MCP `whoami` tool, and the terminal UI, and explain when an account without a plan is read-only.

### Patch Changes

- 70c5281: Update dependencies with known security issues.
- 63a000c: Fix `relic login` and the TUI sign-in stopping with "Server Error" while they wait for approval in the browser.
- 15986a6: Add `--json` to `relic secrets set` and `relic secrets delete`, and look up an organization's pending invitations with an index.
- Updated dependencies [15986a6]
  - @repo/crypto@0.2.0

## 0.3.1

### Patch Changes

- 7e56667: Update Better Auth to 1.7 to pick up its security fixes. Accounts, sessions, and SCIM tokens carry over. SAML providers added without metadata XML now need the identity provider's entity ID before members can sign in.
- 7e56667: Update dependencies to pick up upstream security fixes, including the MCP SDK used by `relic mcp`.
- 18f26ac: Read secret values that are bound to their environment, folder, and name. Relic does not write this format yet, so nothing changes for existing secrets.
- 7e56667: Accept SCIM updates, deactivations, and deletions from identity providers, including the text values Entra ID sends for `active`. These requests were refused before they reached Relic, so removing someone in Okta or Entra ID did not end their access.

## 0.3.0

### Minor Changes

- 77d15b2: Require a Pro plan on the project owner to enable protection on an environment. Turning protection off remains available on Free, and environments that are already protected stay enforced after a downgrade. Show the Pro upgrade prompt in `relic access protect` when the server returns `PROTECTED_ENVIRONMENT_PRO_REQUIRED`.
- ff29c6d: Add scriptable `relic project`, `environment`, `folder`, `member`, `password`, and `secrets set/get/delete` commands; secret references; `relic rotate` for Stripe, AWS, and PostgreSQL; short-lived PostgreSQL leases with `relic run --db-lease`; `relic scan logs` and `relic scan github`; `relic browser install`; an MCP agent policy in `relic.toml`; Touch ID approvals through Relic Desktop; and protected environments with second-member grants and break-glass overrides.
- ff29c6d: Add organization SSO (SAML 2.0 and OIDC) with SCIM provisioning, DNS domain verification, and deprovisioning that revokes project access and queues project key rotation.

### Patch Changes

- 77d15b2: Run organization SSO in a Node action so SAML can use Node's crypto, and require an active Pro plan to register an SSO provider or generate a SCIM token. Signing in with an existing provider stays available after a downgrade.
- Updated dependencies [ff29c6d]
  - @repo/crypto@0.1.0

## 0.2.0

### Minor Changes

- 6a9f64c: Existing Relic accounts can now register, rename and remove passkeys in Dashboard → Settings. Use a passkey to sign in on the web or during CLI device authorization. Google and GitHub remain available. This doesn't change the vault master password or replace device approval.

  Deploy the Better Auth component schema and backend before the web client. Set `SITE_URL` to the browser's public HTTPS origin. Passkeys are bound to its hostname.

## 0.1.0

### Minor Changes

- aac60a8: Add `relic check` to catch missing environment variables before a deploy. It compares required key names from `.env.example`, `.env.sample`, `.env.template`, `--from` files, and optional `--scan` of JS/TS/Python sources with the secrets in an environment, and exits non-zero when a key is missing. `--compare <env>` shows key-name drift between two environments, `--strict` also fails on unused keys and drift, and `--json` prints a machine-readable report. Keys can be skipped with `--ignore` or `[check] ignore` in `relic.toml`. The command reads names only and never fetches or decrypts values; the backend adds a names-only `secret.listSecretNames` query plus `/api/secrets/names` (API key) and `/api/sa/secrets/names` (service token) routes that enforce the same access rules as export.
- aac60a8: Add `relic push` to sync an environment's secrets into a deploy platform's secret store. Supported targets are Vercel (REST API, using `VERCEL_TOKEN` or the Vercel CLI login), Cloudflare Workers (`wrangler secret bulk` on stdin, with a `CLOUDFLARE_API_TOKEN` API fallback), GitHub Actions (`gh secret set`, repository or environment level), and Fly.io (`fly secrets import`). Values are decrypted locally and sent only to the platform, never written to disk or printed. A names-only plan is shown before writing, `--dry-run` stops after the plan, production-like targets ask for confirmation, CI requires `--yes`, and `--prune` is the only way platform secrets get deleted. `--scope` accepts several scopes, such as `client,shared`.

  The secret export endpoints accept an optional `scopes` array and `push` metadata. Push exports record a new `secrets.pushed` audit log action with the target, destination, and count (never values), shown in the dashboard activity feed.

- aac60a8: Add secret rotation tracking. Each secret now records when its value last changed (renames, moves, scope changes, and project key rotation don't reset it), and rotation policies can be set per environment or per secret, with the secret policy taking precedence. New `relic rotation status`, `relic rotation set`, and `relic rotation clear` commands report ages and statuses, and `--fail-on-overdue` fails CI when a secret is overdue, using either a session or `RELIC_SERVICE_TOKEN`. The TUI shows value age and due or overdue markers next to secrets, and `r` sets a policy from the secret or environment view. The web dashboard lists overdue and due-soon secrets, and an opt-in weekly email digest lists overdue secrets. Only names, timestamps, and policies are used; values are never decrypted. Existing secrets are backfilled with `rotation:_backfillValueChangedAt`.
- aac60a8: Add secret history and rollback. Updates and deletes (single and bulk) now keep the previous encrypted value, and deleted secrets can be restored. Retention keeps the last 10 versions per secret on Free and 50 on Pro, based on the project owner's plan. New `relic history` and `relic rollback` commands, and a TUI history view (`t`) with restore. Restores are logged as `secret.restored`. Key rotation re-encrypts history on the owner's device, and the server purges any history left on the old key.

### Patch Changes

- 9c05d01: Add per-identity rate limits for secret export endpoints. API key exports are now limited to 30/min (burst 10) keyed on API key ID, service account exports to 12/min (burst 6) keyed on service account ID. This replaces the previous IP-based limits which could be bypassed via spoofed x-forwarded-for headers.
- 2e6fad8: Tighten per-identity rate limits for secret export endpoints and surface policy on 429s. Both apiKeyExport and serviceAccountExport are now 6 requests/minute with a burst capacity of 3 (down from 30/10 and 12/6 respectively). Normal CI/CD usage (1-2 exports per deploy) is unaffected, but continuous polling clients are now blocked quickly. Rate-limit 429 responses now include Retry-After, X-RateLimit-Limit, and X-RateLimit-Remaining headers so CI logs clearly show the policy and cooldown.
