# Changelog

## 0.4.0

- The approval window shows the database lease and the output setting of an agent's command. This needs CLI 0.20.0 or newer.
- The approval window is taller, so its warning shows without scrolling.

## 0.3.0

- Sign in from the window. It shows the code and opens Relic's page in your browser. This needs CLI 0.18.0 or newer.
- Unlock the Relic CLI with your master password in the window. A new account creates its master password there.
- Change your master password or sign out from the Relic Desktop menu, or from the account at the bottom of the sidebar.
- A project you manage has a Collaborators page. Add and remove people, change roles, give waiting members of an organization access, and rotate a key that waits for it.
- Add Collaborator shows the fingerprint of the key that gets the project key before you confirm. This needs CLI 0.18.0 or newer.
- Allowed Emails, in the account's menu, lists who can find your account by email. Allow or remove an email there. This needs a CLI newer than 0.18.0.
- Share an environment of a project you own with another account by email, from its context menu, its page or the Project menu. You see the fingerprint of their key before you confirm. This needs CLI 0.17.0 or newer.
- Environment Shares, in the account's menu, shows your own key and lists what you share and what is shared with you. Refresh, revoke or leave a share there, or copy the command that uses one. Changing a share needs CLI 0.17.0 or newer.
- A project you manage has a Service Accounts page. Create a token for CI, which is shown once, and revoke it.
- Protect an environment or remove its protection on its page, and approve, deny or revoke access there.
- Request access to a secret in a protected environment, or override the protection with a reason. While your access runs, Show and Copy work as everywhere.
- Show or copy a field of a vault item after Touch ID or your Mac password.
- Edit and delete vault items, link a field to an environment, remove a link, and change an expiration, from the Vault menu, the item's page and its context menu.
- New Credential creates every kind of vault item: databases, SSH keys, certificates, files and secure notes too, with all of their fields. A file item can be filled from a text file on your Mac.
- Edit changes the fields of every kind and can remove an optional field.
- Import a .env or JSON file into an environment or a folder. The sheet shows what is new and what exists before anything is written. This needs CLI 0.17.0 or newer.
- Export an environment or a folder to a .env or JSON file after Touch ID or your Mac password. This needs CLI 0.17.0 or newer.
- Timeline compares an environment or a folder with an earlier time, by names and versions, and restores the secrets you tick. What a restore replaces stays in each secret's history.
- Compare lists the secret names that only one of two environments of a project has, from an environment's context menu, its page or the Project menu. No value is read.
- Copy Run Command and Copy Shell Command copy the `relic run` or `relic shell` command for an environment or a folder, to use in Terminal. A database or SSH item has Copy Connect Command.
- Previews, in the menus of a project you own, lists your expiring names for development secrets. Create or delete one there, or copy the command that runs with it. Creating and deleting need CLI 0.17.0 or newer.
- The sidebar shows the projects of your organizations that you're still waiting for access to.
- New Secret has a Type: text, number, or true or false.
- New Project and Add Collaborator say when everything your plan includes is used.
- Touch ID or your Mac password is asked each time for a new collaborator or service account, access given to a waiting member, an approved request, a removed or overridden protection, a linked vault field, and a shared or refreshed environment.
- Settings has a switch for the Relic CLI's anonymous usage data. Commands that the app runs are never counted. The switch needs CLI 0.18.0 or newer.
- When an agent asks to run a reviewed command, the approval window lists the keys it is limited to and says that only the exit status goes back.
- The approval socket is always in `~/.config/relic/desktop`. The app no longer reads `RELIC_DESKTOP_APPROVAL_DIR`.
- Unlocking the CLI, service accounts, protected environments, a secret's type, a vault field's value, and editing, deleting or unlinking a vault item need CLI 0.17.0 or newer.

## 0.2.0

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
- With CLI 0.17.0 or newer, showing or copying a value is recorded in the project's activity log.
- With CLI 0.17.0 or newer, the bottom of the sidebar shows who is signed in and on which plan.
- Restoring a version, undoing a delete, rotation policies, unarchiving, and changing a scope without the value need CLI 0.17.0 or newer.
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
