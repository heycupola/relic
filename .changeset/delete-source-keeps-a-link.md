---
"@repo/cli": patch
---

`relic import --delete-source` no longer deletes a symbolic link. Deleting the link left the file it points to in place, while the command reported the source as deleted. Now the link stays and the command says why. With `--json`, `sourceDeleted` is `false` and `warnings` has the reason.

A file whose secrets are all in Relic already is deleted, as the docs say. A file that can't be deleted no longer fails an import that stored everything: the command warns and exits with 0.
