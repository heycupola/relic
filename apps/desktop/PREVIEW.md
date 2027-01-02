# Relic local preview

This macOS build is for local testing. It is ad-hoc signed, not notarized or
published, and automatic updates are disabled. Nothing installs itself. Keep
the extracted folder in a private location you control, with the executable
and both libraries together in `bin`.

## Try the CLI

Open Terminal in the extracted folder. These commands don't need a login:

```sh
./bin/relic --help
./bin/relic vault list --help
./bin/relic env --help
```

Vault, sharing and delivery commands require the matching Relic backend. This
archive doesn't deploy one. Use a disposable test account and synthetic items
for preview builds. The desktop app uses the CLI's normal account and default
backend, not development overrides from your terminal.

## Open the app

1. Sign in with `./bin/relic login` and set up your encryption keys with
   `./bin/relic` if needed. `./bin/relic unlock` unlocks an account that has them.
2. Open **Relic Desktop.app**. Its window shows **Connect the Relic CLI**. Use
   **Choose…** to pick the bundled `bin/relic`, check the path and click **Trust**.
3. Unlock with Touch ID or your Mac login. Use **⌃⌥R** to toggle the palette.
   With the window closed, the app stays in the menu bar.
4. Press **⌘N** to add a test entry. **Set expiration** accepts a future
   date and time in your local time zone. Press **⌘↩** to save.
5. Press **⌘5** to see expired credentials, items due in the next 30 days and
   unreadable certificates. **⌘R** reloads the list and **⌘L** locks it.

## Optional Chrome extension

One extension provides both Save and Fill; leave it uninstalled if you don't
need it. It has one extension ID and two separate native hosts: a save-only
host and a macOS fill host, each with its own host manifest and wrapper. Never
reuse the extension ID for another extension.

- **Save** saves a login or API key you enter. It has no page or autofill
  permissions.
- **Fill** fills a supported empty login form on macOS after you check the
  HTTPS origin and approve on your Mac. The page can read filled values. Relic
  doesn't submit the form.

Run this preview's `./bin/relic browser install --extension-id <id>` to write
both native hosts for an unpacked extension ID, or `./bin/relic browser uninstall`
to remove them. It uses the full path to this preview's **bin/relic** rather
than an older installed version. The compiled binary includes its own runtime,
so no separate Bun directory is needed. Install the host files outside the
extension directory. See [the extension guide](apps/browser-extension/README.md).
