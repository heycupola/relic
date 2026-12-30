# withrelic

[Relic](https://withrelic.com) is an end-to-end encrypted secrets manager. This plugin is one skill for projects that already use it. It tells Claude to check which environment variables exist by name, and never to open a `.env` file or ask for a value.

## What you need

The [Relic CLI](https://docs.withrelic.com/introduction#installation), signed in and linked to your project. The plugin doesn't install it, sign in, or change your setup.

## What it runs

The plugin contains no program or hook. The skill has Claude use two commands of the CLI. Both only read:

- `relic check` compares the names your project needs with the names in Relic. It asks Relic's service for the names, and never fetches or decrypts a value.
- `relic guard scan --staged --no-values` lists `.env` files among your staged changes.

The CLI can send anonymous usage events and error reports, never secret names or values. `relic telemetry disable` turns this off. [What it collects](https://docs.withrelic.com/configuration/telemetry) · [Privacy policy](https://withrelic.com/privacy-policy)

## Examples

- "Which environment variables does this project need that are missing in development?"
- "The tests fail on `REDIS_URL`. Is it set in Relic?"
- "Are there any `.env` files in my staged changes?"

## Limits

The skill is an instruction, not a block: Claude can still open a `.env` file that is on disk.
