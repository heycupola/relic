# Relic for Chrome

One Manifest V3 extension with two capabilities for your personal Relic vault:

- **Save** an API key or login you type yourself.
- **Fill** one saved login on its matching HTTPS site (macOS only, opt-in).

Both work only through the Relic CLI on the same device over Chrome native messaging. The extension is plain HTML, CSS, and JavaScript with no dependencies, no background worker, no content scripts, no remote resources, and no browser storage.

## What it does

### Save

Open the popup, choose **Save key** or **Save login**, fill in the fields, and press **Save to vault**. The popup sends one native message to the save-only host (`com.withrelic.browser_host`). The CLI answers only with success or an error code.

- Saving does not read web pages, the clipboard, cookies, or saved browser passwords.
- **Use this site** puts the origin of the active tab in the Website field. The extension reads the tab's address only when you press it.
- **Generate** makes a 24-character password with the browser's `crypto.getRandomValues`, with the same rules as the Mac app.
- If Chrome cannot start the host, the popup keeps what you typed and shows the `relic browser install` command for its own extension ID.
- The save host has no read, list, or export method, so this path cannot get data back from the vault.
- The Relic CLI encrypts the item on your device before it syncs anywhere.

### Fill (macOS)

Fill one personal login on its saved HTTPS site. **The site and its scripts can read both fields immediately.** Use this only on a site you trust. Relic does not submit the form.

1. Open the login page.
2. Click **Relic** in the toolbar and open the **Fill login** tab. Only macOS shows it.
3. Check the origin and select **Choose login…**. A separate window opens, stays open while macOS has focus, and sends the request.
4. Select one username and title in the macOS list. Check the full origin and login again, then select **Fill once**. Cancel any unexpected request.
5. Review the form yourself before you sign in.

Fill rules:

- Only a personal `login` with an explicit HTTPS URL qualifies. The scheme, normalized host, and effective port must match. The path does not restrict access. There is no subdomain, wildcard, or HTTP fallback.
- Use one visible, same-origin POST form in a top-level page without frames. It must have two empty, required inputs in order: text or email with `autocomplete="username"`, then password with `autocomplete="current-password"`. Hidden and submit inputs are allowed. Other controls, action overrides, new-password forms, and unsupported layouts can prevent fill.
- The popup checks the active tab and pins the document, history entry, and form controls. Keep the tab and popup window open. Relic checks the browser's missing-value flag, never reads existing values, and sends no input or submit events. Some sites will not detect these edits.
- Expired logins, duplicate labels, and oversized selections are refused. The dialog allows up to 20 matching logins and 60 seconds. It escapes non-ASCII label characters for display. There is no fallback prompt or saved approval.

## Security properties

- **Minimal permissions.** The manifest requests only `nativeMessaging`, `activeTab`, and `scripting`. There is no `storage`, `tabs`, `cookies`, `clipboardRead`, or `clipboardWrite` permission, no host permissions, no optional permissions, no background worker, and no persistent content scripts. `activeTab` and `scripting` are used only after you press **Use this site** (`activeTab` alone) or open Fill and choose a login.
- **No remote code.** All HTML, CSS, and JavaScript ships in the extension. The extension-page CSP is `default-src 'none'` with `script-src 'self'`, `style-src 'self'`, `img-src 'self'`, `connect-src 'none'`, and no `unsafe-inline` or `unsafe-eval`. There are no remote scripts, styles, fonts, images, or telemetry.
- **No browser storage of values.** The extension never calls browser storage APIs. Save values live only in the popup's memory and are cleared on success or when the popup closes. Fill passes the selected username and password in memory to the checked document in an isolated world; it never displays or saves the pair.
- **User-initiated fill only.** Fill runs only after you click the extension, click **Choose login…** (checked with `event.isTrusted`), and approve a specific login on your Mac. Nothing auto-fills on page load or navigation. Each attempt pins one document, history entry, and pair of form controls, then revokes the pin before writing.
- **Two separate native hosts keep least privilege.** The save-only host cannot read the vault. The fill host is macOS-only, accepts one bounded request, and returns a matching login only after the macOS chooser and confirmation dialog. Both host manifests allowlist the same merged extension ID, but each wrapper sets its own variable (`RELIC_BROWSER_EXTENSION_ID` for save, `RELIC_BROWSER_FILL_EXTENSION_ID` for fill). Remove a host to disable that capability. Do not reuse this extension ID for another extension.

## Install

Chrome 123 or later is required. Fill requires macOS; Save works on macOS, Linux and Windows. Nothing installs itself. You choose which extension the host trusts.

1. **Install the extension.** Get it from the [Chrome Web Store](https://chromewebstore.google.com/detail/mbofjldndffjneofkdkelbgbcneijleb). For a development build, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select this `apps/browser-extension` folder, then copy the 32-letter extension ID shown on the card.

2. **Install the native hosts.** Run:

   ```sh
   relic browser install                      # store build
   relic browser install --extension-id <id>  # unpacked build
   ```

   The command writes both native hosts for the extension ID: `com.withrelic.browser_host` (save) and `com.withrelic.browser_fill` (macOS fill). Without `--extension-id` it uses the store ID. It writes:
   - wrappers at `~/.relic/browser-host/relic-browser-host` and `~/.relic/browser-fill/relic-browser-fill` with mode `700` on macOS and Linux, or `.bat` wrappers in the same folders on Windows;
   - host manifests in the user-level `NativeMessagingHosts` folder for Chrome, Chromium, Brave and Edge on macOS and Linux, or one manifest per host plus a registry entry for each browser on Windows.

   It prints every path and registry key it writes. Run `relic browser uninstall` to remove both hosts.

3. **Sign in to the CLI** with `relic login`, then `relic unlock`, if you have not already done so.

4. Click the extension icon to save or fill.

If the extension ID changes (for example, you load it from a different folder), run `relic browser install --extension-id <id>` again to update both hosts.

## Two allowlists

The extension ID is checked twice for each host:

1. Chrome only starts a host for origins in that host manifest's `allowed_origins`.
2. The CLI host compares the origin that Chrome passes as the first argument with `chrome-extension://$RELIC_BROWSER_EXTENSION_ID/` (save) or `chrome-extension://$RELIC_BROWSER_FILL_EXTENSION_ID/` (fill), which the wrapper sets. They must match exactly. If the variable is missing or is not a valid extension ID, every request is rejected.

## Protocol

### Save host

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

### Fill host

`relic browser-fill <calling-extension-origin>` reads one 4-byte little-endian length followed by at most 1 KiB of compact UTF-8 JSON. Only `method: "vault.fill"`, `origin`, and Chrome's `documentId` are accepted. The native host trusts the configured extension to verify the active document; it cannot see Chrome's tabs.

The CLI uses the existing personal vault store to fetch encrypted records and match them locally. The macOS chooser gets labels on standard input, never passwords. The only successful reply contains `username` and `password`. All refusals return `{"ok":false}`. The popup passes the pair in memory to the checked document in an isolated world. It never displays or saves the pair.

## Privacy

Relic for Chrome does not collect, sell, or transmit data to the developer or any remote server. It exchanges values only with the Relic CLI on the same device through Chrome native messaging. The CLI encrypts saved items on your device; encrypted vault sync and account data are governed by the [Relic Privacy Policy](https://withrelic.com/privacy-policy). The extension has no analytics, telemetry, browser storage, or remote code.

The full extension privacy policy is in [PRIVACY.md](PRIVACY.md). Chrome Web Store listing copy and permission justifications are in [STORE_LISTING.md](STORE_LISTING.md).

## Build the Chrome Web Store upload zip

The extension loads unpacked without a build step. To create the upload archive:

```sh
sh scripts/build-zip.sh
```

This writes `dist/relic-chrome-extension-<version>.zip` with `manifest.json` at the root and only the runtime files: `manifest.json`, `popup.html`, `popup.css`, `popup.js`, `fill.html`, `fill-window.js`, `fill.js`, `host.js`, `password.js`, and the icons and loading animations in `icons/`. The script validates the manifest, permissions, CSP, and required files before zipping, and leaves out tests, documentation, store listing text, and native host templates.

Run the fill tests with:

```sh
bun test fill.test.js
```

## Limits

- Chrome 123 or later, Chromium, Brave and Edge on macOS, Linux and Windows. The Fill host runs on macOS only.
- Save is write-only in the browser. To view or edit entries, use the Relic CLI.
- Fill can write credentials into one supported form after approval. The page can read both fields, and some sites may not detect the programmatic fill. Relic does not submit the form.
