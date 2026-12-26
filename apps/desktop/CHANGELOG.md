# Changelog

## Unreleased

- The app has a main window with a sidebar, the item list and the details of the selected item. It opens when you start the app.
- An item's details show its reference, expiration, modified date, links to project environments and field names.
- The app is in the Dock while a window is open. Close its windows and it stays in the menu bar.
- Settings opens in its own window with ⌘,.
- New Credential has the kind on top and the generator options in the Generate menu. Return saves.
- The palette opens the main window with ⌘O.
- Selections and switches are violet unless you chose an accent color in System Settings.
- Loading spinners are small dot animations: a 0 that turns into a 1, a padlock and an atom.
- The sidebar lists your projects with their environments and folders, grouped by who owns them.
- An environment lists its secrets by name, and a secret shows its scope, rotation state and history.
- Show or copy a project secret's value after Touch ID or your Mac password. A shown value hides after 30 seconds, and a copied one is cleared from the clipboard after 30 seconds.
- Copy a secret as a `KEY=value` line for a .env file.
- Show, copy or restore an earlier version of a secret.
- Add a secret, replace its value, change its scope or delete it. Edit > Undo brings a deleted secret back.
- Create, rename and delete environments and folders.
- Create, rename, archive, unarchive and move projects, and set what every member of an organization can do in one.
- Set a rotation policy for an environment or a secret, and see on the project's page what is overdue or due soon.
- With a CLI newer than 0.16.1, showing or copying a value is recorded in the project's activity log.
- With a CLI newer than 0.16.1, the bottom of the sidebar shows who is signed in and on which plan.
- Restoring a version, undoing a delete, rotation policies, unarchiving, and changing a scope without the value need a CLI newer than 0.16.1.
- The app opens at the place you used last.
- Clearing the clipboard after you save a pasted value no longer reads the clipboard.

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
