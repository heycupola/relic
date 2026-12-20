# @repo/runner

Rust library for secure secret injection. Loaded via Bun FFI from the CLI. It runs a command with the secrets as environment variables in a cleared environment. On Unix the command replaces the calling process, so no process holding decrypted secrets stays alive; on Windows the command runs as a child process and the runner wipes its copies of the secrets from memory after use.

## FFI Interface

Single exported function:

```c
int32_t run_with_secrets(const char *command_json, const char *secrets_json);
```

- `command_json`: JSON array of strings (command + arguments), e.g. `["npm", "run", "deploy"]`
- `secrets_json`: JSON object of key-value pairs, e.g. `{"DATABASE_URL": "postgres://..."}`
- On Unix the command replaces the calling process, so the function does not return once the command starts. It returns `-1` if the command could not be started
- On Windows it returns the command's full 32-bit exit code, or `-1` on error

## Security

### Process Handoff

On Unix the runner calls `exec`: the command replaces the calling process and keeps its PID. Nothing the CLI held in memory, decrypted secrets included, outlives the handoff. Signals are delivered to the command directly, and its exit status goes straight to whatever started the CLI.

Windows has no `exec`, so there the command runs as a child process while the runner waits for it.

### Memory

When the runner returns (always on Windows, and on Unix when the command could not be started), secret values are wiped: they are stored in `Zeroizing<String>` (from the `zeroize` crate), which overwrites memory with zeroes when dropped. The TypeScript side also zeroes its buffers after the FFI call.

### Core Dumps

On Unix, `RLIMIT_CORE` is set to zero before the command starts, and the command inherits the limit. This prevents core dumps that could leak secrets to disk.

Windows has no per-process equivalent. Crash dumps are controlled by Windows Error Reporting, which does not write local dumps unless `LocalDumps` is configured in the registry.

### Environment Isolation

The command starts with a cleared environment (`env_clear()`). Only a small allowlist of system variables is inherited. On Unix:

```
PATH, HOME, USER, SHELL, TERM, LANG, LC_ALL, LC_CTYPE, TMPDIR, TZ
```

On Windows (matched case-insensitively, original casing preserved):

```
PATH, PATHEXT, SYSTEMROOT, SYSTEMDRIVE, WINDIR, COMSPEC, TEMP, TMP, HOME,
USERPROFILE, USERNAME, USERDOMAIN, HOMEDRIVE, HOMEPATH, APPDATA, LOCALAPPDATA,
PROGRAMDATA, ALLUSERSPROFILE, PUBLIC, PROGRAMFILES, PROGRAMFILES(X86),
PROGRAMW6432, COMMONPROGRAMFILES, COMMONPROGRAMFILES(X86), COMMONPROGRAMW6432,
COMPUTERNAME, OS, NUMBER_OF_PROCESSORS, PROCESSOR_ARCHITECTURE,
PROCESSOR_IDENTIFIER, PROCESSOR_LEVEL, PROCESSOR_REVISION, PSMODULEPATH, TERM,
LANG, TZ
```

Secrets are then injected on top of this clean environment.

### Program Resolution (Windows)

`std::process::Command` only appends `.exe` when searching `PATH`, so `npm` would not find `npm.cmd`. On Windows the runner resolves bare names against the child's `PATH` and `PATHEXT` (restricted to `.com`, `.exe`, `.bat`, `.cmd`), skipping the current directory. `.bat` and `.cmd` files are launched through std's `cmd.exe` escaping, which rejects arguments it cannot quote safely.

### Signals

On Unix the command receives signals directly, because it runs as the process the CLI was started as. If the CLI was PID 1 (a container entrypoint), so is the command.

On Windows, Ctrl+C and Ctrl+Break reach every process attached to the console, including the child. The runner registers a console control handler while the child runs so it ignores those events, waits for the child to exit, and returns its exit code.

### Key Validation

Secret keys are validated before injection:

- No empty keys
- No null bytes in keys
- No `=` characters in keys (prevents env injection)

## Platform Support

| Feature | Unix | Windows |
|---------|------|---------|
| Process | Command replaces the caller (`exec`) | Child process; runner waits for it |
| Environment clearing | Yes (allowlist) | Yes (allowlist) |
| Core dump prevention | Yes (`RLIMIT_CORE`) | No (Windows Error Reporting policy) |
| Signals | Delivered to the command directly | Ctrl+C / Ctrl+Break delivered by the console; runner waits for the child |
| `PATHEXT` resolution | n/a | Yes (`.com`, `.exe`, `.bat`, `.cmd`) |
| Exit code | The command's own status, reported to its parent directly | Full 32-bit code as `i32` |
| Secret injection | Yes | Yes |
| Zeroizing | Only when the command could not be started | Yes |

Prebuilt binaries are provided for: `darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`.

## Build

```bash
cargo build --release
```

Output:

| Platform | Library |
|----------|---------|
| macOS | `librelic_runner.dylib` |
| Linux | `librelic_runner.so` |
| Windows | `relic_runner.dll` |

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

Library search order:

1. `apps/cli/prebuilds/<platform>/` (production)
2. `packages/runner/target/release/` (development)
3. `packages/runner/target/debug/` (development fallback)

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
cargo clippy -- -D warnings
cargo fmt --check
```
