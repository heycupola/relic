# Chrome Web Store listing

Copy these fields into the Chrome Web Store developer dashboard for the merged **Relic** extension.

## Store listing

**Extension name (max 45 characters):**

```text
Relic
```

**Short description (max 132 characters):**

```text
Save API keys and logins to your encrypted Relic vault. Fill supported logins on macOS after you approve each use.
```

**Category:** Developer Tools

**Language:** English

**Detailed description:**

```text
Relic for Chrome connects your browser to your personal Relic vault through the Relic CLI on the same device.

SAVE API KEYS AND LOGINS
• Open the Relic popup, type an API key or login, and choose Save to vault.
• The Relic CLI encrypts the item on your device. The browser does not store the value.
• Saving does not read pages, tabs, the clipboard, cookies, or saved browser passwords.
• The save host can only save. It has no read, list, or export method.

FILL A SAVED LOGIN (macOS)
• Open a supported HTTPS login page, click Relic, and choose Fill.
• Relic opens a separate window that stays open while you choose a login and approve the fill on your Mac.
• The saved URL must match the site's exact HTTPS origin, including its port. Relic fills only one visible, same-origin POST form with two empty, required fields: username and password. It does not submit the form.
• The site can read both fields once filled. Use Fill only on sites you trust.
• Fill is opt-in and runs only after you click Choose login and approve a specific login on your Mac.

MINIMAL ACCESS
• Permissions: nativeMessaging, activeTab, and scripting. No host permissions, browser storage, tabs, cookies, or clipboard access.
• No background worker, persistent content scripts, analytics, telemetry, or remote code.
• Save-only and fill requests use separate native hosts with separate privileges.

REQUIREMENTS
• Install and sign in to the Relic CLI on the same device: https://withrelic.com
• Run relic browser install once to connect the extension to the CLI (Relic CLI 0.14.0 or later).
• Chrome 123 or later. Fill requires macOS.
• Setup guide: https://docs.withrelic.com/guides/browser-extension

Relic is an end-to-end encrypted secrets manager for developers and AI agents. Learn more at https://withrelic.com
```

## Single purpose

```text
Save API keys and logins that you type into your personal Relic vault, and fill one saved login on its matching HTTPS site after you approve it on your Mac.
```

## Permission justifications

**`nativeMessaging`**

```text
Required to send the item you type to the Relic CLI on the same device for local encryption, and to request a fill from the local Relic CLI. The extension does not contact any remote server.
```

**`activeTab`**

```text
Required to identify the active tab's HTTPS origin and target only that tab when you open Fill and click Choose login. The extension has no persistent access to tabs, browsing history, or other sites.
```

**`scripting`**

```text
Required to run the fill function in the active tab's isolated world after you approve a specific login. No content scripts are declared and nothing runs until you click Choose login.
```

**Host permissions:** None requested.

**Remote code:** No. All HTML, CSS, and JavaScript is packaged in the extension. The extension-page CSP is `default-src 'none'` with `script-src 'self'`, `style-src 'self'`, `img-src 'self'`, and `connect-src 'none'`, with no `unsafe-inline` or `unsafe-eval`.

## Privacy practices

- **Data handled:** Authentication information (API keys, usernames, and passwords you enter to save, and the login returned for a fill you approve), plus the active tab's HTTPS origin when you open Fill.
- **How it is used:** Only to provide the extension's single purpose: saving an item to the user's Relic vault through the local Relic CLI, and filling the one login the user selects and approves.
- **Where it goes:** Only to the Relic CLI on the same device through Chrome native messaging. The extension does not send data to the developer or any remote server, and has no analytics or telemetry.
- **Browser storage:** None. The extension requests no `storage` permission and does not use cookies, `localStorage`, `sessionStorage`, or IndexedDB.
- **Sharing and sale:** The extension does not sell, rent, or share data with third parties. It does not use data for advertising, profiling, creditworthiness, or any purpose unrelated to its single purpose.
- **Limited Use:** The extension's use of data is limited to its single purpose and complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.
- **Privacy policy URL:** https://github.com/heycupola/relic/blob/main/apps/browser-extension/PRIVACY.md ([PRIVACY.md](PRIVACY.md), which covers the extension; the website policy covers the Relic service)

## Store assets

Upload these from [`store/`](store). The screenshots render the real popup and Fill window with example data.

- **Store icon (128×128):** `store-icon-128.png`
- **Screenshots (1280×800), in order:** `screenshot-1-save-api-key.png`, `screenshot-2-save-login.png`, `screenshot-3-fill-site.png`, `screenshot-4-approve-fill.png`, `screenshot-5-permissions.png`
- **Small promo tile (440×280):** `promo-small-440x280.png`
- **Marquee promo tile (1400×560):** `promo-marquee-1400x560.png`

## Additional fields

- **Homepage URL:** https://withrelic.com
- **Support URL:** https://github.com/heycupola/relic/issues

## Upload archive

Run `sh scripts/build-zip.sh` and upload `dist/relic-chrome-extension-<version>.zip`. The archive contains `manifest.json` at the root, the popup and fill pages, their scripts and stylesheet, and the four icons. It excludes tests, documentation, store listing text, and native host templates.
