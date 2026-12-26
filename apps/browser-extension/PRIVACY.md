# Relic for Chrome privacy policy

Last updated: December 25, 2026

Relic for Chrome is a Manifest V3 extension that saves credentials to your personal Relic vault and, on macOS, fills a saved login on its matching HTTPS site after you approve the request. This policy describes what the extension does with data. It supplements the [Relic Privacy Policy](https://withrelic.com/privacy-policy), which covers the Relic service and account.

## What the extension handles

- **Save:** the API key or login you type into the popup, including name, username, password, and optional website URL.
- **Fill:** on macOS, the username and password of the one login you select and approve for the active HTTPS site.
- **Active site:** the origin (scheme, host, and port) of the active tab, used to match a saved login and show you which site will receive it, or to fill in the Website field when you press **Use this site**.

The extension does not read page text, existing form values, clipboard contents, cookies, saved browser passwords, browsing history, or tabs other than the active tab when you open Fill or press **Use this site**.

## Where data goes

The extension communicates only with the Relic CLI installed on the same device through Chrome native messaging:

- Save sends the item you typed to the save-only native host (`com.withrelic.browser_host`). The Relic CLI encrypts it on your device. The save host has no read, list, or export method.
- Fill sends the active origin and Chrome's document ID to the macOS fill host (`com.withrelic.browser_fill`). The Relic CLI matches a saved login locally and returns the selected username and password only after you choose a login and confirm in the macOS dialog.

The extension does not send data to the developer, analytics providers, or any remote server. It has no network access (`connect-src 'none'`), no remote code, and no telemetry. Encrypted vault data that the Relic CLI syncs to your Relic account is handled under the [Relic Privacy Policy](https://withrelic.com/privacy-policy).

## Browser storage and retention

The extension requests no `storage` permission and does not use `localStorage`, `sessionStorage`, IndexedDB, or cookies. Saved values stay in popup memory and are cleared after a successful save or when the popup closes. Fill credentials stay in memory during the approved attempt, then are written to the checked form fields, and are never displayed or saved by the extension. The extension keeps no data after it closes.

Vault items are retained in your Relic vault under your control. You can view, edit, or delete them with the Relic CLI.

## Page access and user control

- Save does not access web pages, the clipboard, cookies, or browser passwords. It reads the address of the active tab only when you press **Use this site**.
- Fill uses `activeTab` and `scripting` only after you open the extension's Fill login tab and click **Choose login…**. It requires a visible, top-level, same-origin HTTPS page with one supported empty POST form. It checks the browser's missing-value flag rather than reading existing values, pins the document and controls, and writes the pair once after your approval. Relic does not submit the form.
- The site you fill can read both fields immediately after the write. Use Fill only on sites you trust. Cancel any request you did not expect.

## Permissions

| Permission        | Why it is needed                                                                                                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nativeMessaging` | Exchange the save request or fill request with the Relic CLI on the same device. No remote server is contacted by the extension.                                                                   |
| `activeTab`       | Read the active tab's HTTPS origin and target that tab only after you open Fill, or read its origin when you press **Use this site**. No persistent access to tabs, history, or other sites.                                                            |
| `scripting`       | Check the active tab's login form when you click **Choose login…**, then fill it after you approve a specific login. No content scripts are declared and nothing runs in a page before that click. |

The extension requests no host permissions and no optional permissions.

## Sharing and sale

The extension does not sell, rent, or share data with third parties. It does not use data for advertising, profiling, creditworthiness, or any purpose unrelated to saving and filling credentials at your request.

## Changes and contact

If this policy changes, the updated version will be published with the extension and in this repository. Questions about privacy can be sent to `can@withrelic.com`.
