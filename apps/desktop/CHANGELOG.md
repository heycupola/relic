# Changelog

## Unreleased

- The app has a main window with a sidebar, the item list and the details of the selected item. It opens when you start the app and never shows saved values.
- An item's details show its reference, expiration, modified date, links to project environments and field names.
- The app is in the Dock while a window is open. Close its windows and it stays in the menu bar.
- Settings opens in its own window with ⌘,.
- New Credential has the kind on top and the generator options in the Generate menu. Return saves.
- The palette opens the main window with ⌘O.
- Selections and switches are violet unless you chose an accent color in System Settings.
- Loading spinners are small dot animations: a 0 that turns into a 1, a padlock and an atom.

## 0.1.2

- The palette shows only the next likely keys. The menu beside them still lists every shortcut.
- Settings has shorter text, and shows the agent approval status only when approvals are unavailable.

## 0.1.1

- The app has its own icon in Finder, Spotlight and system dialogs.
- The menu bar shows the Relic mark instead of a lock. A dot beside it means the vault is unlocked.

## 0.1.0

First public release of Relic Desktop.

- Signed and notarized universal macOS app for Apple silicon and Intel Macs.
- Automatic updates through Sparkle with a signed feed and signed updates.
- Installable with Homebrew: `brew install --cask heycupola/tap/relic-desktop`.
