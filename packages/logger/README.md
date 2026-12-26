# @repo/logger

Shared logging and telemetry for Relic. Provides the CLI and TUI with tagged file logs and optional PostHog analytics.

## Usage

```typescript
import { initLogger, createLogger, trackEvent } from "@repo/logger";

await initLogger();

const log = createLogger("cli");
log.info("Starting up");
log.debug("Detailed info");

trackEvent("cli_run_started", { mode: "session", inherit_env: false });
```

## Exports

### Core

| Export              | Description                                                               |
| ------------------- | ------------------------------------------------------------------------- |
| `initLogger()`      | One-time setup: loads config, sets up transports, registers shutdown hook |
| `createLogger(tag)` | Returns a tagged Consola logger instance                                  |

### Telemetry

| Export                                | Description                                        |
| ------------------------------------- | -------------------------------------------------- |
| `trackEvent(event, properties?)`      | Send event to PostHog and log it                   |
| `trackError(source, error, context?)` | Send `error_occurred` event with message and stack |
| `flushTelemetry()`                    | Flush and shut down PostHog client                 |

### Telemetry Preferences

| Export                             | Description                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `saveTelemetryPreference(enabled)` | Write preference to `telemetry.json`                                                           |
| `getTelemetryPreference()`         | Read the preference that counts (`null` until one is saved)                                    |
| `pendingTelemetryNotice()`         | The notice this run owes: `"first-run"`, `"turned-off"`, or `null` (always without a terminal) |
| `TELEMETRY_TURNED_OFF_NOTICE`      | Text of the `"turned-off"` notice                                                              |

### Paths

| Export           | Description                                                                          |
| ---------------- | ------------------------------------------------------------------------------------ |
| `getConfigDir()` | Config directory (`~/.config/relic/`, or `~/.config/relic-dev/` in dev mode)         |
| `getLogsDir()`   | Logs directory (`~/.config/relic/logs/`, or `~/.config/relic-dev/logs/` in dev mode) |

On Windows, `~/.config/relic/` is replaced with `%APPDATA%\relic\`.

## Logging

Built on [Consola](https://github.com/unjs/consola).

- **Dev mode** (`DEV=true`): console output + file transport, default level `info`
- **Production**: file transport only, default level `warn`
- **CI**: file transport only, telemetry disabled

### Log Files

| Mode | File                                 |
| ---- | ------------------------------------ |
| Dev  | `~/.config/relic-dev/logs/debug.log` |
| Prod | `~/.config/relic/logs/relic.log`     |

Override with `RELIC_LOG_FILE`.

Log format: `[ISO timestamp] [LEVEL] [tag] message`

## Telemetry

PostHog events go through a telemetry proxy. Don't include secret names, values, environment names, or account identifiers in event properties.

Events are sent only when all conditions are met:

- `RELIC_POSTHOG_KEY` is configured
- `RELIC_TELEMETRY` is not `"false"`
- Not in CI
- Not in dev mode
- Stored preference is `true`. The first run in a terminal saves it with the notice, so without a saved preference nothing is sent

Each event includes `platform`, `arch`, and `node_version` as properties.

The CLI's [telemetry helper](../../apps/cli/lib/telemetry.ts) waits up to two seconds to flush queued events before `process.exit` or a Unix `exec`. A successful `exec` replaces the native CLI without running `beforeExit`, so `relic run` and `relic shell` can't report the command's final status on Unix. Windows still reports the child's exit status when telemetry is enabled.

Preference is stored in `~/.config/relic/telemetry.json` (or `~/.config/relic-dev/telemetry.json` in dev mode) as `{ "enabled": true, "version": 2 }`. A file without the version is from CLI 0.18.0 or earlier. Versions up to 0.17.0 could save `true` without showing the notice, and the file doesn't say which version saved it, so its `true` counts as off. The next run in a terminal says so once and saves off.

## Environment Variables

| Variable              | Description                                         | Default                               |
| --------------------- | --------------------------------------------------- | ------------------------------------- |
| `RELIC_LOG`           | Log level (`debug`, `info`, `warn`, `error`, `off`) | Dev: `info`, Prod: `warn`             |
| `RELIC_LOG_FILE`      | Log file path                                       | See log files table                   |
| `RELIC_TELEMETRY`     | Set to `"false"` to disable                         | Enabled                               |
| `RELIC_POSTHOG_KEY`   | PostHog API key                                     | Empty (disables telemetry)            |
| `RELIC_TELEMETRY_URL` | PostHog proxy host                                  | `https://telemetry.withrelic.com`     |
| `DEV`                 | Dev mode                                            | `"true"` enables                      |
| `CI`                  | CI mode                                             | Disables telemetry and console output |

## Development

```bash
bun test
bun scripts/watch.ts    # Watch an existing log file from packages/logger
```
