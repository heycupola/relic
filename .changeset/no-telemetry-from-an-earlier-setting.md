---
"@repo/cli": patch
"@repo/logger": patch
"@repo/tui": patch
---

Telemetry is off for an installation where CLI 0.18.0 or earlier had saved it as on. Versions up to 0.17.0 could save that without a terminal to show the notice in, and the file doesn't say which version saved it, so that setting is no longer used. The next run in a terminal says once that telemetry is off, and `relic telemetry enable` turns it on, also where you had run it before. If telemetry was off, it stays off without a notice.
