# @repo/runner

The Rust dynamic library used by `relic run` and `relic shell`. The CLI handles authentication and decryption, then calls the runner through Bun FFI to launch the command with a filtered environment. The [MCP server](../../apps/cli/mcp/server.ts) uses a separate subprocess path: review mode discards both streams, while the original tools capture and redact output on a best-effort basis.

## FFI Interface

Single exported function:

```c
int32_t run_with_secrets(const char *command_json, const char *secrets_json);
```

- `command_json`: a nonempty JSON array of strings (program and arguments), e.g. `["npm", "run", "deploy"]`.
- `secrets_json`: a JSON object of environment overrides, e.g. `{"APP_MODE": "test"}`, or a null pointer for no overrides.
- Both JSON inputs must be null-terminated UTF-8 strings when supplied.
- **Unix:** A successful `exec` never returns. Run the call in a separate process if your application or test harness must continue.
- **Windows:** The function waits for the child and returns its 32-bit exit code as `int32_t`.
- **Errors:** Invalid input or a failed launch returns `-1`. The CLI maps that result to `127`.

## Security

### Process Handoff

On Unix, `CommandExt::exec` replaces the calling process's address space, including the Bun heap, while keeping its PID. No separate CLI process retains decrypted values while the command runs. Successful `exec` does not run Rust destructors, JavaScript `finally` blocks, or exit hooks. The CLI flushes queued telemetry before calling the runner.

On Windows, the CLI remains alive while the child runs.

### Memory

When the call returns, Rust clears values wrapped in `Zeroizing<String>` on drop and TypeScript clears the two FFI buffers. This does not guarantee erasure of every copy in JavaScript or in the OS. The command receives plaintext values in its environment and can pass them to its own children.

### Core Dumps

On Unix, the runner requests a zero `RLIMIT_CORE` limit before launch. The command inherits the limit. System crash collectors may apply their own policies.

Windows has no per-process equivalent. Crash dumps are controlled by Windows Error Reporting, which does not write local dumps unless `LocalDumps` is configured in the registry.

### Environment Isolation

The runner calls `env_clear()` before adding the following system variables. On Unix:

```text
PATH, HOME, USER, SHELL, TERM, LANG, LC_ALL, LC_CTYPE, TMPDIR, TZ
```

On Windows (matched case-insensitively, original casing preserved):

```text
PATH, PATHEXT, SYSTEMROOT, SYSTEMDRIVE, WINDIR, COMSPEC, TEMP, TMP, HOME,
USERPROFILE, USERNAME, USERDOMAIN, HOMEDRIVE, HOMEPATH, APPDATA, LOCALAPPDATA,
PROGRAMDATA, ALLUSERSPROFILE, PUBLIC, PROGRAMFILES, PROGRAMFILES(X86),
PROGRAMW6432, COMMONPROGRAMFILES, COMMONPROGRAMFILES(X86), COMMONPROGRAMW6432,
COMPUTERNAME, OS, NUMBER_OF_PROCESSORS, PROCESSOR_ARCHITECTURE,
PROCESSOR_IDENTIFIER, PROCESSOR_LEVEL, PROCESSOR_REVISION, PSMODULEPATH, TERM,
LANG, TZ
```

The runner applies `secrets_json` last. With `--inherit-env`, the CLI includes parent variables in that map except names prefixed with `RELIC_` or `_RELIC_` (case-insensitive). Secrets override inherited values. `relic shell` adds its shell markers after merging the environment.

### Program Resolution (Windows)

`std::process::Command` only appends `.exe` when searching `PATH`, so `npm` would not find `npm.cmd`. On Windows the runner resolves bare names against the child's `PATH` and `PATHEXT` (restricted to `.com`, `.exe`, `.bat`, `.cmd`), skipping the current directory. `.bat` and `.cmd` files are launched through std's `cmd.exe` escaping, which rejects arguments it cannot quote safely.

### Signals

On Unix, signals sent to the native CLI's PID reach the command directly. Its parent observes the original exit status or terminating signal. Bash and Zsh display `128 + N` for signal `N`; the runner no longer converts signals to numeric exit codes.

If the native CLI is PID 1 in a Linux container, so is the command. Use `docker run --init` or install a `SIGTERM` handler in the command so it can stop gracefully.

On Windows, Ctrl+C and Ctrl+Break reach every process attached to the console, including the child. The runner registers a console control handler while the child runs so it ignores those events, waits for the child to exit, and returns its exit code.

### Key Validation

Secret keys are validated before injection:

- No empty keys
- No null bytes in keys
- No `=` characters in keys (prevents env injection)

## Platform Support

| Feature              | Unix                                                      | Windows                                                                  |
| -------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| Process              | Command replaces the caller (`exec`)                      | Child process; runner waits for it                                       |
| Environment clearing | Yes (allowlist)                                           | Yes (allowlist)                                                          |
| Core dump prevention | Yes (`RLIMIT_CORE`)                                       | No (Windows Error Reporting policy)                                      |
| Signals              | Delivered to the command directly                         | Ctrl+C / Ctrl+Break delivered by the console; runner waits for the child |
| `PATHEXT` resolution | n/a                                                       | Yes (`.com`, `.exe`, `.bat`, `.cmd`)                                     |
| Exit code            | The command's own status, reported to its parent directly | Full 32-bit code as `i32`                                                |
| Secret injection     | Yes                                                       | Yes                                                                      |
| FFI buffer cleanup   | On return from a failed launch                            | On return after exit or error                                            |

Prebuilt binaries are provided for: `darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`.

## Build

```bash
cargo build --release
```

Output:

| Platform | Library                 |
| -------- | ----------------------- |
| macOS    | `librelic_runner.dylib` |
| Linux    | `librelic_runner.so`    |
| Windows  | `relic_runner.dll`      |

## TypeScript Integration

The CLI loads the library via Bun `dlopen`:

```typescript
import { dlopen, FFIType } from "bun:ffi";

const lib = dlopen(libPath, {
  run_with_secrets: {
    args: [FFIType.cstring, FFIType.cstring],
    returns: FFIType.i32,
  },
});
```

Library search order in the [CLI loader](../../apps/cli/ffi/helper.ts):

- **Standalone executable:** beside the binary, then `../lib/`, then `../prebuilds/<platform>/`, relative to the executable directory.
- **Development:** `target/release/`, `target/debug/`, then `prebuilt/<platform>/`, relative to `packages/runner/`.

## Dependencies

- `libc` - Unix system calls (setrlimit)
- `windows-sys` - Windows console control handler (`SetConsoleCtrlHandler`)
- `serde` + `serde_json` - JSON deserialization
- `zeroize` - Secure memory wiping

## Development

```bash
cargo build          # Debug build
cargo build --release  # Release build
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

After `cargo build --release`, run the FFI smoke test from the repository root on macOS or Linux:

```bash
DEV=true RELIC_SMOKE_PARENT_ONLY=1 bun apps/cli/scripts/runner-smoke.ts
```

CI runs the smoke test from source and as a compiled Bun executable on Linux, macOS, and Windows. The Unix tests call the runner in a helper process so a successful `exec` replaces only that helper.
