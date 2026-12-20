---
"@repo/cli": minor
"@repo/runner": minor
---

On macOS and Linux, `relic run` and `relic shell` now hand the process over to your command instead of staying alive as its parent. The command takes the place of the Relic process, so nothing Relic held in memory, decrypted secrets included, outlives the handoff. The command keeps Relic's PID, receives signals directly, and reports its own exit status: a command killed by a signal is now reported as killed by that signal (shells still show `128 + N`) instead of Relic exiting with `128 + N`. `relic shell` no longer prints a message when you leave the shell, and the `cli_run_completed` and `cli_shell_completed` telemetry events are only sent when the command could not be started. If `relic run` is a container's entrypoint, your command now runs as PID 1: handle `SIGTERM` in your program or start the container with an init process (`docker run --init`). Windows is unchanged.
