# Relic for VS Code and Cursor

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/cupola.relic-vscode)](https://marketplace.visualstudio.com/items?itemName=cupola.relic-vscode)
[![Open VSX](https://img.shields.io/open-vsx/v/cupola/relic-vscode)](https://open-vsx.org/extension/cupola/relic-vscode)

Run, debug, and test your code with [Relic](https://withrelic.com) secrets without needing a plaintext `.env` file.

Relic encrypts secret values on your device before uploading them. The extension uses secret names for diagnostics. The `relic` CLI decrypts values locally and injects them into the processes it starts.

Read the [security whitepaper](https://docs.withrelic.com/security/whitepaper) and [threat model](https://docs.withrelic.com/security/threat-model) for the encryption design and its limits.

## Install

- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=cupola.relic-vscode)
- [Open VSX](https://open-vsx.org/extension/cupola/relic-vscode) for Cursor

## Requirements

- The [Relic CLI](https://docs.withrelic.com/introduction#installation), logged in with `relic login`.
- A project linked with `relic init` (a `relic.toml` in your workspace).

The extension activates when your workspace contains a `relic.toml`.

## Features

### Environment picker

The status bar shows the default Relic environment for runs, tasks, shells, debugging, and missing-secret warnings. Click it (or run **Relic: Select Environment**) to choose from the environments of the linked project. The choice is saved per workspace.

### Run with secrets

**Relic: Run with Secrets** asks for a command and runs it in a terminal as:

```sh
relic run -e <environment> -- <your command>
```

### Tasks

Every `package.json` script is available under **Tasks: Run Task → relic**, running through `relic run` with the selected environment and the package manager your project uses. You can also define tasks yourself:

```jsonc
// .vscode/tasks.json
{
  "version": "2.0.0",
  "tasks": [
    { "type": "relic", "script": "dev", "label": "dev (relic)" },
    { "type": "relic", "command": "bun run migrate", "environment": "staging" },
    { "type": "relic", "command": ["python", "manage.py", "runserver"], "folder": "api" },
    { "type": "relic", "command": ["bun", "run", "worker.ts"], "profile": "worker" },
  ],
}
```

When `environment` is omitted, the task uses the environment selected in the status bar at the moment it runs.

### Profiles

A task or launch configuration can name a profile declared in `relic.toml`. The extension then runs `relic run -e <environment> --profile <name> -- …`, so the process receives only that profile's keys:

```toml
[profiles.worker]
environment = "development"

[profiles.worker.keys]
POSTGRES_URL = "database/URL"
```

- Profiles are only used when you name one. The extension never picks one for you, and the status bar, **Run with Secrets**, the Relic shell, and missing-secret warnings keep using the whole environment.
- `profile` can't be combined with `folder` or `scope`.
- If the profile pins an environment, that environment is used when `environment` is omitted. A different explicit `environment` is an error, as is a profile that isn't declared in the nearest `relic.toml`. In both cases nothing runs.
- Profile names use letters, digits, `-`, and `_`, and start with a letter or digit. Anything else is rejected before the CLI runs.
- Personal vault items are never requested from the editor.

Profiles need a Relic CLI that supports `--profile`. Older CLIs report an unknown option.

### Relic shell

Pick **Relic Shell** from the terminal profile dropdown (or run **Relic: Open Shell with Secrets**) to get a shell with secrets loaded via `relic shell`. If your CLI doesn't have `relic shell` yet, you get a plain terminal with instructions to prefix commands with `relic run`.

### Debugging

Run **Relic: Debug Current File with Secrets** (also in the editor's run menu) to debug the active Node.js, TypeScript, Bun, or Python file with secrets injected. Or add `"relic": true` to a launch configuration:

```jsonc
// .vscode/launch.json
{
  "configurations": [
    {
      "type": "node",
      "request": "launch",
      "name": "API",
      "program": "${workspaceFolder}/src/index.js",
      "relic": true,
    },
    {
      "type": "bun",
      "request": "launch",
      "name": "Worker",
      "program": "${workspaceFolder}/worker.ts",
      "relic": { "environment": "staging" },
    },
    {
      "type": "node",
      "request": "launch",
      "name": "API (profile)",
      "program": "${workspaceFolder}/src/index.js",
      "relic": { "profile": "api" },
    },
    {
      "type": "debugpy",
      "request": "launch",
      "name": "Django",
      "program": "${workspaceFolder}/manage.py",
      "args": ["runserver", "--noreload"],
      "relic": true,
    },
  ],
}
```

`relic` accepts `true` or `{ "environment", "folder", "scope", "profile" }`; see [Profiles](#profiles). Bun needs the [Bun extension](https://marketplace.visualstudio.com/items?itemName=oven.bun-vscode); Python needs the [Python Debugger extension](https://marketplace.visualstudio.com/items?itemName=ms-python.debugpy).

### Missing-secret warnings

The extension warns when JavaScript or TypeScript (`process.env.X`, `process.env["X"]`, `import.meta.env.X`, `Bun.env.X`) or Python (`os.environ["X"]`, `os.getenv("X")`, `os.environ.get("X")`) reads a variable that isn't a secret in the selected environment. Quick fixes open the Relic TUI to add it, copy the name, or ignore the variable for the workspace.

### Copy a key check for your agent

Place the cursor on `DATABASE_URL` in `process.env.DATABASE_URL`, run **Relic: Copy Key Check for Agent** from the Command Palette, and paste the task into your coding agent. It asks the agent to call `check-keys` with `{"keys":["DATABASE_URL"]}` and report missing names only. The command copies no other source text and makes no calls to the agent or server.

The agent needs a [Relic MCP connection](https://withrelic.com/agents) launched with `relic mcp --mode check` or `relic mcp --mode review`. The MCP server determines the target, independently of the editor's environment picker.

### Allow a command for agents

Run **Relic: Allow a Command for Agents**. Enter the exact command, then pick its environment and the keys it gets. The extension adds an `[[agent.commands]]` entry to `relic.toml` and leaves the file unsaved, so you can check it first. Once the file has an entry, agents that use the original MCP tools can run only the commands in it. See [Limit what a command gets](https://docs.withrelic.com/guides/coding-agents#limit-what-a-command-gets) for the optional database lease and failed output.

**Relic: Show Agent Runs** opens a terminal with `relic agent log`: what agents asked to run in this project, and the result. It needs Relic CLI 0.20.0 or later.

**Relic: Suggest a Smaller Agent Policy** compares the entries with what agents asked for in the last 30 days and shows a smaller `relic.toml` as a diff. Choose **Change relic.toml** to take it over. The file stays unsaved, so you can check it first. It needs Relic CLI 0.21.0 or later. See [what the suggestions are based on](https://docs.withrelic.com/guides/coding-agents#make-the-policy-smaller).

## Settings

| Setting                      | Default             | Description                                                     |
| ---------------------------- | ------------------- | --------------------------------------------------------------- |
| `relic.cliPath`              | `relic`             | Path to the CLI. Machine-scoped, so workspaces can't change it. |
| `relic.diagnostics.enabled`  | `true`              | Show missing-secret warnings.                                   |
| `relic.diagnostics.severity` | `warning`           | `error`, `warning`, `information`, or `hint`.                   |
| `relic.diagnostics.ignore`   | common runtime vars | Names that never produce a warning.                             |
| `relic.tasks.packageScripts` | `true`              | Offer `package.json` scripts as Relic tasks.                    |

## Limitations

- On macOS and Linux, `relic run` starts programs with a minimal environment plus your secrets. The extension re-applies a launch configuration's `env` for you, but other variables from your editor aren't inherited.
- Node.js debugging attaches over an inspector port, so child processes aren't debugged automatically. Point `runtimeExecutable` at `node` or `tsx`, not a package manager.
- Python debugging on Windows and remote/WSL/container workspaces are untested.

See the [editor guide](https://docs.withrelic.com/guides/editor) for details.
