# @repo/tui

Terminal UI for Relic. Built with OpenTUI and React. Provides interactive secret and project operations from the terminal.

When a [coding agent](https://docs.withrelic.com/guides/coding-agents) reports a missing key, add its value here in a private terminal. Ask the agent to repeat the name check.

## Tech Stack

- **OpenTUI** (`@opentui/core`, `@opentui/react`) -- Terminal UI framework
- **React** -- Component model
- **Convex** -- Real-time backend
- **@repo/auth** -- Authentication and session management

## Screens

| Screen         | Description                                      |
| -------------- | ------------------------------------------------ |
| Login          | Device code OAuth (Google, GitHub, passkey, SSO) |
| Password Setup | Master password creation and key generation      |
| Recovery Code  | A code to save after the setup, or to skip       |
| Unlock         | Master password, another device, recovery code   |
| Home           | Project list with create, rename, archive        |
| Project        | Environment, folder, and secret operations       |

## Features

- Project management (create, rename, archive)
- Environment management (create, rename, delete)
- Folder management (create, rename, delete)
- Secret operations (view, create, update, delete)
- Secrets editor for bulk changes (`.env` and JSON formats)
- Fuzzy filter and command palette
- Collaborator management (add, change role, revoke with key rotation)
- Organization projects (create, give waiting members access)
- Pro plan upgrade and billing portal
- Master password change, or a new one without the old one from a device that has the key
- Recovery code: make, replace and check it
- Unlock with another device or browser, and approve one that waits
- Themes with a dark and a light look, saved in `tui.json`

## Navigation

| Key                       | Action                         |
| ------------------------- | ------------------------------ |
| `j` / `k` or arrows       | Move down / up                 |
| `Enter`                   | Open                           |
| `Esc`                     | Clear the filter, then go back |
| `/`                       | Filter the list                |
| `Ctrl+P` / `Ctrl+K` / `?` | Command palette                |
| `g`                       | Open dashboard                 |
| `p`                       | Change the master password     |
| `r`                       | Recovery code                  |
| `a`                       | Approve a device               |
| `q`                       | Quit                           |

The [keybindings page](https://docs.withrelic.com/configuration/keybindings) has the full list.

`p`, `r` and `a` work on the home screen. On the unlock screen, `Ctrl+O` asks another device and `Ctrl+R` takes the recovery code.

## Unlocking

A device opens the account's private key with `unlockPrivateKey` of [`@repo/auth`](../auth/README.md): from the key saved in its keychain, or from the master password. So no screen may take a missing password for a locked device. `utils/unlock.ts` decides whether the unlock screen shows.

- The recovery code is made on this device and saved only after two of its groups are typed back. Until then an older code stays valid.
- A request to another device shows a code computed from its one-time key. The approving side checks the typed code against that key before it encrypts anything, and the code never goes to the server.
- `rotateUserKeys` replaces the keys of the account. The recovery code and the passkeys stop working with the old ones, and the home screen asks for a new code. No screen calls it yet.

## Structure

```text
├── index.tsx           # Entry point
├── router.tsx          # Client-side routing
├── context.tsx         # AppProvider (user, auth, Pro status)
├── api.ts              # Convex HTTP client
├── pages/              # LoginPage, PasswordSetupPage, HomePage, ProjectPage
├── components/
│   ├── ui/             # Shell, List, Field, Toast, Logo, and the dialogs every screen uses
│   ├── auth/           # AuthFrame, the steps of the setup and of unlocking, LogoutConfirm
│   ├── home/           # Home frame, project rows, commands, dialogs for the password, recovery, devices
│   ├── project/        # ProjectScreen, its panes, rows, notices, commands, and dialogs
│   ├── modals/         # ManageCollaborators, ApproveMembers, BulkImport, SecretHistory, payment
│   ├── recovery/       # NewRecoveryCode, for the setup and the home screen
│   ├── shared/         # ErrorBoundary, LoginButton
│   └── PasswordInput.tsx
├── theme/              # Theme registry, saved choice, terminal colors
│   └── themes/         # One file for each theme besides Relic and System
├── hooks/              # useProjects, useProjectPage, useSecrets, useSharing
├── convex/             # ConvexAuthProvider, useUserKeys, useDeviceAuth
├── testing/            # An account in memory for the tests
├── types/              # API types, models, keyboard
└── utils/              # Constants, bulk import parsing, fuzzy matching, clipboard
```

A screen draws with the roles of `useTheme()`, not with colors of its own. The CLI loads `theme/registry.ts` and `theme/preferences.ts` for `relic theme`, so those two don't import OpenTUI or React.

## Caching

The TUI and CLI share a SQLite **user key cache** (`relic.db`) in the [config directory](../auth/README.md#storage). Cached user keys survive session expiry and are cleared on explicit logout.

The [CLI's project cache](../../apps/cli/README.md#caching) is separate. When you edit secrets in the TUI, the backend updates `updatedAt` on the affected environment or folder. The CLI checks that timestamp before reusing cached secrets.

## Development

```bash
bun start             # Start with hot reload
bun run dev:tui       # Hot reload with DEV=true and separate development credentials
bun run log:watch     # Watch the configured log file
```
