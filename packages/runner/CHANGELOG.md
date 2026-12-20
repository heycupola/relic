# @repo/runner

## 0.3.0

### Minor Changes

- 21dc3bc: On macOS and Linux, `relic run` and `relic shell` now use [the Rust runner's `exec` path](https://docs.withrelic.com/development/runner#macos-and-linux-behavior). Your command keeps the native CLI's PID and receives the injected values without a separate CLI process retaining them. Windows behavior is unchanged.

  - **Breaking for Unix FFI callers:** `run_with_secrets` no longer returns on success. Call it in a separate process if the caller must keep running.
  - **Supervisors:** Check for termination by signal instead of looking only for a numeric exit code. Bash and Zsh still display `128 + N` for signal `N`.
  - **Containers:** If the native CLI runs as PID 1, use `docker run --init` or handle `SIGTERM` in your program.
  - **After launch:** Relic no longer prints a shell departure message or sends `cli_run_completed` or `cli_shell_completed` after a successful `exec`.

## 0.2.0

### Minor Changes

- 19a539d: Add beta support for Windows. `relic run` now starts commands on Windows with a cleared environment and an allowlist of system variables, finds `.cmd` and `.bat` shims such as `npm.cmd` through `PATHEXT`, stays alive through Ctrl+C to report the command's exit code, and loads the runner and TUI libraries correctly from the standalone `relic.exe`. Config lives in `%APPDATA%\relic`, the password file fallback is restricted to the current user on every platform, and `relic upgrade` detects the binary that is actually running (including Scoop and install-script installs) and explains how to upgrade when Windows locks `relic.exe`. A PowerShell installer is available at `irm https://withrelic.com/install.ps1 | iex`.
