# withrelic

[Relic](https://withrelic.com) is an end-to-end encrypted secrets manager. This plugin is one skill. It tells Claude to check which environment variables exist by name with `relic check`, and never to open a `.env` file or ask for a value.

The plugin contains no program or hook, and it sends nothing itself. The skill uses the Relic CLI, which you [install](https://docs.withrelic.com/introduction#installation) and sign in to yourself. `relic check` compares names only and never fetches a value.

The CLI talks to Relic's service and decrypts values on your computer. It can send anonymous usage events and error reports, never secret names or values; `relic telemetry disable` turns this off. [What it collects](https://docs.withrelic.com/configuration/telemetry)

## Limits

The skill is an instruction, not a block: Claude can still open a `.env` file that is on disk. The guard that stops known reads of `.env` and key files is part of the full Relic plugin, which Cupola publishes in its own marketplace. The full plugin includes a skill for the same work, so use one of the two.
