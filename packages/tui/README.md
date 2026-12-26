# @repo/tui

Terminal UI for Relic. Built with OpenTUI and React. Provides interactive secret and project operations from the terminal.

When a [coding agent](https://docs.withrelic.com/guides/coding-agents) reports a missing key, add its value here in a private terminal. Ask the agent to repeat the name check.

## Tech Stack

- **OpenTUI** (`@opentui/core`, `@opentui/react`) -- Terminal UI framework
- **React** -- Component model
- **Convex** -- Real-time backend
- **@repo/auth** -- Authentication and session management

## Screens

| Screen          | Description                                      |
| --------------- | ------------------------------------------------ |
| Login           | Device code OAuth (Google, GitHub, passkey, SSO) |
| Password Setup  | Master password creation and key generation      |
| Password Unlock | Master password verification on return           |
| Home            | Project list with create, rename, archive        |
| Project         | Environment, folder, and secret operations       |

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
- Password change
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
| `q`                       | Quit                           |

The [keybindings page](https://docs.withrelic.com/configuration/keybindings) has the full list.

## Structure

```text
├── index.tsx           # Entry point
├── router.tsx          # Client-side routing
├── context.tsx         # AppProvider (user, auth, Pro status)
├── api.ts              # Convex HTTP client
├── pages/              # LoginPage, PasswordSetupPage, HomePage, ProjectPage
├── components/
│   ├── ui/             # Shell, List, Field, Toast, Logo, and the dialogs every screen uses
│   ├── auth/           # AuthFrame, LogoutConfirm
│   ├── home/           # Home frame, project rows, commands, ChangePasswordDialog
│   ├── project/        # ProjectScreen, its panes, rows, notices, commands, and dialogs
│   ├── modals/         # ManageCollaborators, ApproveMembers, BulkImport, SecretHistory, payment
│   ├── shared/         # ErrorBoundary, LoginButton
│   └── PasswordInput.tsx
├── theme/              # Theme registry, saved choice, terminal colors
│   └── themes/         # One file for each theme besides Relic and System
├── hooks/              # useProjects, useProjectPage, useSecrets, useSharing
├── convex/             # ConvexAuthProvider, useUserKeys, useDeviceAuth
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
