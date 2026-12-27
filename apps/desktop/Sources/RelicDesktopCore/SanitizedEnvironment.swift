import Darwin
import Foundation

/// Builds the child environment from scratch. Nothing from the app's own environment is
/// inherited except a validated `TMPDIR`; tokens such as `RELIC_API_KEY` or `DEV` never pass through.
public enum SanitizedEnvironment {
    public static let systemPath = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]

    public static func make(
        executable: ValidatedExecutable,
        home: String,
        user: String,
        temporaryDirectory: String?,
        isTrustedDirectory: (String) -> Bool = SanitizedEnvironment.isTrustedDirectory
    ) -> [String: String] {
        // The CLI may be a script whose `#!/usr/bin/env bun` interpreter lives next to it.
        let candidates = [
            (executable.configuredPath as NSString).deletingLastPathComponent,
            (executable.resolvedPath as NSString).deletingLastPathComponent,
        ] + systemPath
        var seen = Set<String>()
        let path = candidates.filter { $0.hasPrefix("/") && seen.insert($0).inserted && isTrustedDirectory($0) }

        var environment: [String: String] = [
            "HOME": home,
            "USER": user,
            "LOGNAME": user,
            "PATH": path.joined(separator: ":"),
            "LANG": "en_US.UTF-8",
            "TERM": "dumb",
            "NO_COLOR": "1",
            "FORCE_COLOR": "0",
            // The CLI counts the commands that a person runs. These are the app's, and nobody was asked.
            "RELIC_TELEMETRY": "false",
        ]
        if let temporaryDirectory, temporaryDirectory.hasPrefix("/"), !temporaryDirectory.contains(":"),
           !temporaryDirectory.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }) {
            environment["TMPDIR"] = temporaryDirectory
        }
        return environment
    }

    /// The environment for the current user, derived from the password database rather than `$HOME`.
    public static func current(for executable: ValidatedExecutable) -> [String: String] {
        var home = NSHomeDirectory()
        var user = NSUserName()
        if let entry = getpwuid(getuid()) {
            home = String(cString: entry.pointee.pw_dir)
            user = String(cString: entry.pointee.pw_name)
        }
        return make(
            executable: executable,
            home: home,
            user: user,
            temporaryDirectory: ProcessInfo.processInfo.environment["TMPDIR"]
        )
    }

    public static func isTrustedDirectory(_ path: String) -> Bool {
        var info = stat()
        guard stat(path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR else { return false }
        guard info.st_uid == getuid() || info.st_uid == 0 else { return false }
        return info.st_mode & S_IWOTH == 0
    }
}
