# Relic local preview

This macOS build is for local testing. It is ad-hoc signed, not notarized or
published. Nothing installs itself. Keep the extracted folder in a private
location you control, with the executable and both libraries together in `bin`.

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

## Open the palette

1. Sign in with `./bin/relic login` and set up your encryption keys with
   `./bin/relic` if needed.
2. Open **Relic Desktop.app**. From the lock icon in the menu bar, choose the
   bundled `bin/relic` in Settings. Check the path and confirm **Trust**.
3. Unlock with Touch ID or your Mac login. Use **⌃⌥R** to toggle the palette.
4. Press **⌘N** to add a test entry. **Set expiration** accepts a future
   date and time in your local time zone. Press **⌘↩** to save.
5. Press **⌘5** to see expired credentials, items due in the next 30 days and
   unreadable certificates. **⌘R** reloads the list and **⌘L** locks it.

## Optional Chrome extensions

Both extensions work independently. Leave either or both uninstalled.
Each has a different extension ID, host manifest and wrapper. Never reuse
the Save ID for Fill.

- [Relic Save](apps/browser-extension/README.md) saves a login or API key
  you enter. It has no page or autofill permissions.
- [Relic Fill](apps/browser-fill/README.md) fills a supported empty login
  form after you check the HTTPS origin and approve on your Mac. The page
  can read filled values. Relic doesn't submit the form.

Follow the respective guide for manual native messaging setup. When replacing
`__ABSOLUTE_RELIC_PATH__`, use the full path to this preview's **bin/relic**,
not an older installed version. The compiled binary includes its own runtime,
so `__BUN_BIN_DIR__` can be replaced with `/usr/bin`. Install the host files
outside the extension directories.
