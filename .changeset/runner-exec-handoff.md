---
"@repo/cli": minor
"@repo/runner": minor
---

On macOS and Linux, `relic run` and `relic shell` now use [the Rust runner's `exec` path](https://docs.withrelic.com/development/runner#macos-and-linux-behavior). Your command keeps the native CLI's PID and receives the injected values without a separate CLI process retaining them. Windows behavior is unchanged.

- **Breaking for Unix FFI callers:** `run_with_secrets` no longer returns on success. Call it in a separate process if the caller must keep running.
- **Supervisors:** Check for termination by signal instead of looking only for a numeric exit code. Bash and Zsh still display `128 + N` for signal `N`.
- **Containers:** If the native CLI runs as PID 1, use `docker run --init` or handle `SIGTERM` in your program.
- **After launch:** Relic no longer prints a shell departure message or sends `cli_run_completed` or `cli_shell_completed` after a successful `exec`.
