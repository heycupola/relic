---
"@repo/cli": patch
"@repo/logger": patch
---

The CLI sends no telemetry before its notice was shown. A run whose stderr isn't a terminal, such as one that an app or a script starts, used to count as the first run: the notice went nowhere and telemetry was on from then. Such a run now shows no notice, saves no preference and sends nothing, and the next run in a terminal shows the notice. A run in CI never counts as the first run either. `relic telemetry status`, `enable` and `disable` take `--json` and print `{ "enabled": true }` or `{ "enabled": false }`. Without a saved preference the status is off, and `enable` and `disable` fail when the preference can't be saved.
