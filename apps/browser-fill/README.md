# Relic Fill for Chrome (macOS, opt-in)

Fill one personal login on its saved HTTPS site. **The site and its scripts can read both fields immediately.** Use this only on a site you trust. Relic does not submit the form.

This extension is separate from [Relic Save](../browser-extension/README.md). Save has no fill permission. Neither extension needs the other.

## Set up manually

1. Use Chrome 123 or later on macOS. Sign in with `relic login` using a CLI build that includes `browser-fill`.
2. Open `chrome://extensions`. Enable **Developer mode** and select **Load unpacked**. Choose `apps/browser-fill`. Copy the **Relic Fill** extension ID, never the Save ID.
3. Copy `native-host/relic-browser-fill.sh.template` to `~/.relic/browser-fill/relic-browser-fill`. Create the private directory first. Replace `__FILL_EXTENSION_ID__` with that ID. Replace `__ABSOLUTE_RELIC_PATH__` with the absolute path from `command -v relic`. Replace `__BUN_BIN_DIR__` with the directory that contains `bun`. Run `chmod 700 ~/.relic/browser-fill/relic-browser-fill`.
4. Copy `native-host/com.withrelic.browser_fill.json.template` to `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.withrelic.browser_fill.json`. Create the folder if necessary. Replace `__ABSOLUTE_FILL_WRAPPER_PATH__` with the absolute wrapper path, without `~`. Set `__FILL_EXTENSION_ID__` to the same Fill ID. Keep only this origin in `allowed_origins`.

Set `RELIC_BROWSER_FILL_EXTENSION_ID` only in the fill wrapper. Chrome checks the manifest. The CLI checks the exact caller origin against the wrapper ID. Update both files if the ID changes. To disable fill, remove this extension, its host manifest and its wrapper.

## Fill once

Open the login page. Click **Relic Fill** in the toolbar. A separate popup stays open while macOS has focus. Check the origin and select **Choose login…**. Select one username and title in the macOS list. Check the full origin and login again, then select **Fill once**. Cancel any unexpected request. Review the form yourself before you sign in.

- Only a personal `login` with an explicit HTTPS URL qualifies. The scheme, normalized host and effective port must match. The path does not restrict access. There is no subdomain, wildcard or HTTP fallback.
- Use one visible, same-origin POST form in a top-level page without frames. It must have two empty, required inputs in order: text or email with `autocomplete="username"`, then password with `autocomplete="current-password"`. Hidden and submit inputs are allowed. Other controls, action overrides, new-password forms and unsupported layouts can prevent fill.
- The popup checks the active tab and pins the document, history entry and form controls. Keep the tab and popup open. Relic checks the browser's missing-value flag, never reads existing values, and sends no input or submit events. Some sites will not detect these edits.
- Expired logins, duplicate labels and oversized selections are refused. The dialog allows up to 20 matching logins and 60 seconds. It escapes non-ASCII label characters for display. There is no fallback prompt or saved approval.

## Privacy and protocol

The popup uses only `activeTab`, `scripting` and `nativeMessaging`. It has no background worker, persistent content scripts, storage, clipboard access, remote scripts or telemetry. It does not access browser passwords.

`relic browser-fill <calling-extension-origin>` reads one 4-byte little-endian length followed by at most 1 KiB of compact UTF-8 JSON. Only `method: "vault.fill"`, `origin` and Chrome's `documentId` are accepted. The native host trusts the configured extension to verify the active document; it cannot see Chrome's tabs.

The CLI uses the existing personal vault store to fetch encrypted records and match them locally. The macOS chooser gets labels on standard input, never passwords. The only successful reply contains `username` and `password`. All refusals return `{"ok":false}`. The popup passes the pair in memory to the checked document in an isolated world. It never displays or saves the pair.
