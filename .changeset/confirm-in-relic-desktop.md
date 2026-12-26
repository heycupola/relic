---
"@repo/cli": minor
---

`relic vault reveal`, `relic access approve`, `relic env share` and `relic env refresh` can be confirmed in Relic Desktop instead of at a terminal. The app runs them with `--review --json` to get what there is to confirm, and with `--desktop --stdin --json` and its ticket to carry it out. `--desktop` never falls back to a prompt, and it is refused in CI and with `RELIC_API_KEY` or `RELIC_SERVICE_TOKEN`. These commands add seven `--json` error codes: `desktop_unavailable`, `desktop_unsupported`, `approval_required`, `approval_busy`, `approval_failed`, `ticket_rejected` and `review_changed`.

Approving a protected environment request now names the environment and folder that you reviewed. The server refuses the approval when the request's names point at another location by then.

`relic mcp` sends the key names of a reviewed run to Relic Desktop with its approval request, as the terminal prompt already shows them. The CLI no longer reads `RELIC_DESKTOP_APPROVAL_DIR`.
