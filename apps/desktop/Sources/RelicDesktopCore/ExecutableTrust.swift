import CryptoKit
import Darwin
import Foundation

/// An executable the user explicitly trusted, pinned by resolved location and content hash.
public struct ValidatedExecutable: Codable, Equatable, Sendable {
    public let configuredPath: String
    public let resolvedPath: String
    public let sha256: String
    public let size: Int64

    public init(configuredPath: String, resolvedPath: String, sha256: String, size: Int64) {
        self.configuredPath = configuredPath
        self.resolvedPath = resolvedPath
        self.sha256 = sha256
        self.size = size
    }

    public var shortFingerprint: String { String(sha256.prefix(16)) }
}

/// Validates a user-configured CLI path. Never consults PATH or the working directory.
public struct ExecutableValidator: Sendable {
    public var currentUID: uid_t
    /// Groups whose write access is considered as trusted as root (wheel, admin).
    public var trustedGroupIDs: Set<gid_t>
    public var maxFileSize: Int64

    public init(currentUID: uid_t = getuid(), trustedGroupIDs: Set<gid_t> = [0, 80], maxFileSize: Int64 = 512 * 1024 * 1024) {
        self.currentUID = currentUID
        self.trustedGroupIDs = trustedGroupIDs
        self.maxFileSize = maxFileSize
    }

    public func validate(path: String) throws(ExecutableTrustError) -> ValidatedExecutable {
        try Self.checkSyntax(path)
        guard let resolvedPointer = realpath(path, nil) else { throw .notFound }
        let resolved = String(cString: resolvedPointer)
        free(resolvedPointer)

        var info = stat()
        guard lstat(resolved, &info) == 0 else { throw .notFound }
        guard info.st_mode & S_IFMT == S_IFREG else { throw .notRegularFile }
        guard access(resolved, X_OK) == 0 else { throw .notExecutable }
        guard info.st_mode & (S_ISUID | S_ISGID) == 0 else { throw .setIDBit }
        guard Int64(info.st_size) <= maxFileSize else { throw .tooLarge }
        try checkOwnership(info, path: resolved)

        var directory = (resolved as NSString).deletingLastPathComponent
        while true {
            var dirInfo = stat()
            guard stat(directory, &dirInfo) == 0 else { throw .notFound }
            try checkOwnership(dirInfo, path: directory)
            if directory == "/" { break }
            directory = (directory as NSString).deletingLastPathComponent
        }

        return ValidatedExecutable(
            configuredPath: path,
            resolvedPath: resolved,
            sha256: try Self.sha256(ofFileAt: resolved, maxBytes: maxFileSize),
            size: Int64(info.st_size)
        )
    }

    /// Re-validates a trusted executable and fails if it now resolves elsewhere or its bytes changed.
    public func verify(_ trusted: ValidatedExecutable) throws(ExecutableTrustError) -> ValidatedExecutable {
        let current = try validate(path: trusted.configuredPath)
        guard current.resolvedPath == trusted.resolvedPath, current.sha256 == trusted.sha256 else {
            throw .changedSinceTrusted
        }
        return current
    }

    public static func checkSyntax(_ path: String) throws(ExecutableTrustError) {
        guard path.hasPrefix("/") else { throw .notAbsolute }
        guard path.count <= 1024,
              !path.unicodeScalars.contains(where: { $0.properties.generalCategory == .control })
        else { throw .unsafePathComponents }
        let components = path.split(separator: "/", omittingEmptySubsequences: false).dropFirst()
        guard !components.isEmpty else { throw .unsafePathComponents }
        for component in components {
            if component.isEmpty || component == "." || component == ".." || component.hasPrefix("~") {
                throw .unsafePathComponents
            }
        }
    }

    private func checkOwnership(_ info: stat, path: String) throws(ExecutableTrustError) {
        guard info.st_uid == currentUID || info.st_uid == 0 else { throw .unsafeOwner(path) }
        if info.st_mode & S_IWOTH != 0 { throw .writableByOthers(path) }
        if info.st_mode & S_IWGRP != 0, !trustedGroupIDs.contains(info.st_gid) {
            throw .writableByOthers(path)
        }
    }

    static func sha256(ofFileAt path: String, maxBytes: Int64) throws(ExecutableTrustError) -> String {
        guard let handle = FileHandle(forReadingAtPath: path) else { throw .unreadable }
        defer { try? handle.close() }
        var hasher = SHA256()
        var total: Int64 = 0
        while true {
            let chunk: Data?
            do {
                chunk = try handle.read(upToCount: 1 << 20)
            } catch {
                throw .unreadable
            }
            guard let chunk, !chunk.isEmpty else { break }
            total += Int64(chunk.count)
            guard total <= maxBytes else { throw .tooLarge }
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
