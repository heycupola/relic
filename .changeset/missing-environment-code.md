---
"@repo/backend": patch
---

The server's reason reaches the client again when an environment or folder is missing, or when an export is refused. In production, `check-keys`, `relic check`, `relic run`, `relic export` and `relic history` got only "Server Error", because Convex drops the code of an error that crosses a nested call. This needs no CLI update.
