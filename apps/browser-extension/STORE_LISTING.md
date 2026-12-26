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
Save API keys and logins to your encrypted Relic vault without leaving the browser. On a Mac, fill a saved login on its own site after you approve it.

Relic for Chrome works through the Relic CLI on the same device. You need the CLI and a Relic account to use it.

SAVE API KEYS AND LOGINS
• Click Relic, type an API key or login, and choose Save to vault.
• The Relic CLI encrypts the item on your device before it syncs.
• For a login, Use this site adds the address of the open tab, and Generate makes a strong password.
• Saving does not read page content, the clipboard, cookies, or saved browser passwords.
• Saving is one-way: this part of the extension cannot read, list, or export your vault.

FILL A SAVED LOGIN (macOS ONLY)
• Open an HTTPS login page, click Relic, and open Fill login.
• Click Choose login, pick a login, and approve it on your Mac. Every fill needs a new approval.
• The saved URL must match the site's exact HTTPS domain and port.
• Fill supports simple login forms with one empty username field and one empty password field. Some sites are not supported.
• Relic never submits the form. The site can read both fields once they are filled, so use Fill only on sites you trust.

MINIMAL ACCESS
• Three permissions: nativeMessaging, activeTab, and scripting.
• No standing access to any site, and nothing fills on page load.
• No analytics, telemetry, or remote code.
• The extension does not store your keys or passwords in the browser.

GET STARTED
1. Install the Relic CLI (0.14.0 or later) from https://withrelic.com
2. Run relic login, then run relic once to set your master password.
3. Run relic browser install to connect the extension.

Save works on macOS, Linux, and Windows. Fill requires macOS. Chrome 123 or later.

Setup guide: https://docs.withrelic.com/guides/browser-extension
Source code: https://github.com/heycupola/relic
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
Required to identify the active tab's HTTPS origin and target only that tab when you open Fill and click Choose login, and to add its origin to the Website field when you click Use this site. The extension has no persistent access to tabs, browsing history, or other sites.
```

**`scripting`**

```text
Required to check the active tab's login form when you click Choose login, and to fill it after you approve a specific login. No content scripts are declared and nothing runs in a page before that click.
```

**Host permissions:** None requested.

**Remote code:** No. All HTML, CSS, and JavaScript is packaged in the extension. The extension-page CSP is `default-src 'none'` with `script-src 'self'`, `style-src 'self'`, `img-src 'self'`, and `connect-src 'none'`, with no `unsafe-inline` or `unsafe-eval`.

## Privacy practices

- **Data handled:** Authentication information (API keys, usernames, and passwords you enter to save, and the login returned for a fill you approve), plus the active tab's origin when you open Fill or click Use this site.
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

## Distribution

- **Payments:** Contains in-app purchases (the extension needs a Relic account with a paid plan)
- **Visibility:** Public
- **Regions:** All regions

## Test instructions

```text
Use the test account in the credentials field. It has an active plan, so no payment is needed.
1. Install the CLI: https://withrelic.com
2. Run: relic login
3. Run: relic (set a master password)
4. Run: relic browser install
5. Click the Relic icon, enter a name and any test value, then Save to vault. Run: relic vault list to see it.
Fill needs macOS and a saved login whose URL matches the open HTTPS page.
Guide: https://docs.withrelic.com/guides/browser-extension
```

## Upload archive

Run `sh scripts/build-zip.sh` and upload `dist/relic-chrome-extension-<version>.zip`. The archive contains `manifest.json` at the root, the popup and fill pages, their scripts and stylesheet, and the four icons. It excludes tests, documentation, store listing text, and native host templates.
