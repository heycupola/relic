# Local deployment receipts

Use a receipt to check which platform accepted a key during a push from this machine.
It does not prove that the platform still holds the key or that an application uses it.

## Record and look up a push

Sign in with `relic login`. Add `--record-receipt` to each push you want to record.
The first command below **writes to Vercel Preview**. It uses the example
[`api` profile](../apps/docs/guides/profiles.mdx) that maps `database/URL` to `DATABASE_URL`.

```sh
relic push -e development -t vercel --vercel-target preview --profile api --record-receipt
relic where DATABASE_URL --deployments
relic where database/URL --deployments --json
```

Both flags require your own login outside CI. Unset `RELIC_API_KEY` and `RELIC_SERVICE_TOKEN`.
Relic verifies your account with the server. The receipt stays local. The usual push audit still applies.

- Relic records only the names written or removed after **all** adapter calls succeed.
  Dry runs, cancellations, failures, and unchanged keys produce no receipt.
- If Relic cannot save the receipt, it warns you. The push still succeeded. Do not retry it to create a receipt.
- Plain `relic where KEY` still reads only `relic.toml` offline.
  `--deployments` adds history for your account and `project_id`. No profile is required.
  You can use `RELIC_PROJECT_ID` outside a project. If both IDs exist, they must match.
- A bare key matches an output or source key. `folder/KEY` matches a source in that folder.
  Folder names ignore case. Look up `--prune` removals by output name: the source is unknown.

## Interpret the result

`--json` keeps `key`, `declared`, `usages`, and `note` for current declarations.
With `--deployments`, it adds `deployments.{projectId,recorded,deliveries,note}`.
`recorded` means at least one matching local event, including a removal.
Each delivery lists `recordedAt` (UTC), `environment`, `target`, `destination`, `profile`,
`output`, `source`, `matches`, and `status` (`upsert` or `remove`).
The source is a key or `folder/KEY`, or `null` for a removal.
The command exits with 0 for a declaration or receipt match, and 1 for no match or an error.

## Storage and deletion

The SQLite file `~/.config/relic/deployment-receipts.db` contains **unencrypted names** and user and project IDs.
Relic hides unrecognized destinations. It never stores secret values, sizes, hashes, tokens, or plans in receipts.
The store requires a private POSIX directory (`0700`) and file (`0600`), outside projects and without symlinks.
`DEV=true` uses `~/.config/relic-dev/`.

Relic keeps up to 200 pushes per user and project, 2,000 total, and 1,000 changed names per push.
It skips an oversized receipt. Lookups show the newest 500 matching events from the last 180 days.
The next recorded push deletes expired receipts. Normal logout leaves the receipts in place.
Use `relic logout --clear-receipts` to remove your account's records across projects.
If the CLI can't verify your account or write to the store, it warns you and still signs out.

To clear history for **all logins and projects** in this store, close Relic first.
Delete `deployment-receipts.db` and any `deployment-receipts.db-journal`, `deployment-receipts.db-wal`,
or `deployment-receipts.db-shm` files in the same directory. This does not change any platform.
