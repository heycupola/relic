---
"@repo/cli": minor
---

More commands work from scripts and apps. `relic service-account create`, `list` and `revoke`, `relic access protect`, `unprotect`, `deny` and `revoke`, `relic env create`, `delete` and `revoke`, and `relic vault delete` and `unlink` now accept `--json`. `relic env revoke --yes` skips the confirmation and works without a terminal. `relic access request --json` and the outgoing requests in `relic access list --json` also show the reason, the end reason and the creation time.

The new `relic limits` command shows how many projects and shares your plan includes and how many are used. The new `relic project unarchive` command brings an archived project back.

`relic vault update --stdin --merge` changes only the name and fields you pass, and `--if-revision` stops the update when the item has changed.

`relic secrets set --create-only` fails when the secret already exists, and `--type` sets the value type, which `--json` now shows. `relic secrets get` works in protected environments with an approved access grant, or with the one you pass in `--grant`.

`relic secrets`, `export`, `history`, `rollback`, `timeline`, `rotation`, `rotate` and `import` accept an environment or folder ID as well as a name.

`--json` errors have two new codes: `secret_exists` and `item_not_found`. Vault commands now also use the common codes, such as `network` and `password_required`.

Fixed: `relic vault add` and `relic vault update` accept `--stdin` with `--generate` when the input leaves out the generated field. `relic access request`, `override` and `list` and `relic env list` now print `--json` failures as JSON.
