# Relic Save (Chrome extension)

A Manifest V3 popup that saves one API key or login to your Relic vault. You type the entry yourself and press **Save to Relic**. The popup sends one native message to the Relic CLI on this device. The CLI answers only with success or an error code.

Plain HTML, CSS, and JavaScript. No build step and no dependencies.

## What it does not do

- It does not read web pages, tabs, the clipboard, cookies, or saved browser passwords.
- It has no content scripts, background worker, remote resources, or browser storage.
- The only permission is `nativeMessaging`.
- The host only saves. It has no read, list, or export method, so the extension cannot get data back from the vault.

## Install

Nothing installs itself. You do every step by hand, so you control which extension the host trusts.

1. **Load the extension.** Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select this `apps/browser-extension` folder. Copy the 32-letter extension ID shown on the card.

2. **Create the wrapper.** Copy `native-host/relic-browser-host.sh.template` to a stable location, for example `~/.relic/browser-host/relic-browser-host`, and replace:
   - `__EXTENSION_ID__` with the extension ID from step 1.
   - `__ABSOLUTE_RELIC_PATH__` with the output of `command -v relic`.
   - `__BUN_BIN_DIR__` with the folder that contains `bun` (`dirname "$(command -v bun)"`).

   Then restrict it:

   ```sh
   chmod 700 ~/.relic/browser-host/relic-browser-host
   ```

3. **Install the host manifest.** Copy `native-host/com.withrelic.browser_host.json.template` to `com.withrelic.browser_host.json` in Chrome's host folder, and replace:
   - `__ABSOLUTE_WRAPPER_PATH__` with the absolute wrapper path from step 2 (no `~`).
   - `__EXTENSION_ID__` with the same extension ID.

   | OS    | User-level host folder                                              |
   | ----- | ------------------------------------------------------------------- |
   | macOS | `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` |
   | Linux | `~/.config/google-chrome/NativeMessagingHosts/`                     |

   Chromium, Brave, and Edge use their own profile folders.

4. **Sign in to the CLI** with `relic login` if you have not already done so.

5. Click the extension icon, enter an entry, and save.

If the extension ID changes (for example, you load it from a different folder), update both files.

## Two allowlists

The extension ID is checked twice:

1. Chrome only starts the host for origins in the manifest `allowed_origins`.
2. The CLI host compares the origin that Chrome passes as the first argument with `chrome-extension://$RELIC_BROWSER_EXTENSION_ID/`, which the wrapper sets. They must match exactly. If the variable is missing or is not a valid extension ID, every request is rejected.

## Protocol

The host runs `relic browser-host <origin> [--parent-window=<n>]`. Any other arguments are rejected.

Each message is a 4-byte little-endian unsigned length followed by that many bytes of UTF-8 JSON. The host reads exactly one frame of 1 to 16 KiB within 15 seconds, then writes one response and exits. Empty, oversized, truncated, or trailing data is rejected.

Request (no other keys are allowed at any level):

```json
{ "method": "vault.save", "item": { "kind": "api", "name": "Example", "fields": { "value": "…" } } }
```

```json
{
  "method": "vault.save",
  "item": {
    "kind": "login",
    "name": "Example",
    "fields": { "username": "…", "password": "…", "url": "https://example.com" }
  }
}
```

`url` is optional. If present, it must be an absolute `http` or `https` URL without embedded credentials.

| Field      | Limit                                                         |
| ---------- | ------------------------------------------------------------- |
| `name`     | 1–128 characters, no control characters or surrounding spaces |
| `value`    | up to 8192 characters, not blank, no NUL                      |
| `username` | 1–512 characters, no control characters                       |
| `password` | up to 4096 characters, not blank, no NUL                      |
| `url`      | up to 2048 characters                                         |

Response, and nothing else:

```json
{ "ok": true }
```

```json
{ "ok": false, "error": "origin_not_allowed" }
```

Error codes: `origin_not_allowed`, `invalid_frame`, `message_too_large`, `invalid_message`, `timeout`, `save_failed`. Errors never include submitted values or internal error text. The host does not log the request, and the wrapper discards stderr.

## Limits

- Chrome on macOS and Linux only. Windows needs a registry entry and a `.bat` wrapper, which are not provided.
- No icon files are included, so Chrome shows its default letter icon.
- The popup can only save. To view or edit entries, use the Relic CLI.
