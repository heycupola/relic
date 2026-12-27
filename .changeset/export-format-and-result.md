---
"@repo/cli": minor
---

`relic export` has `--format env` and `--format json` for the file format. With `--format`, `--json` prints one JSON document about the export (the file, the number of secrets and the warnings), prints a failure as the JSON error, and never asks. It needs `--output`. `--json` without `--format` still means the JSON file format.

`relic export --output` writes the values to that file only. It no longer writes a temporary file beside it first.
