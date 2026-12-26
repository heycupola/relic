---
"@repo/cli": minor
"@repo/backend": patch
---

More `--json` results that an app can read without matching a sentence:

- `relic access list --json` has `environmentId` and `folderId` in every request, and `relic access protect`, `unprotect`, `request` and `override` take `--environment-id` and `--folder-id` in place of the names.
- The review of `relic access approve` names the approving account. If another account is signed in by the time of the approval, nothing is approved.
- New error codes: `request_exists` (with `requestId`), `request_not_found` and `request_closed` for access requests, `user_not_found` and `already_member` for `relic member add`, `item_changed` for a vault item that changed elsewhere, and `limit_reached` (with `limit`) for the service accounts of a project. These cases had the code `failed` before. `relic member role`, `member remove` and `service-account revoke` answer `item_not_found` for someone or something that isn't there.
- `relic vault link` without `--override` for a name that exists keeps `invalid_option` and adds `confirmation: "override"` and `confirmationMessage`.
- `relic limits --json` has `serviceAccounts` with `used` and `limit`.
- `relic service-account create` answers `no_keys` for an account without encryption keys, where it said `password_required`.
- `relic access list --project` and `relic org approve --project` fail with `project_not_found` for a project that doesn't exist. Both printed an empty result before.
