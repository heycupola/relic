import Foundation

/// The text of a file on disk, for the content of a file item. Nothing here keeps the file's path.
public struct VaultFileText: Sendable {
    /// Nil when the file's name can't be the name of an item's file.
    public let name: String?
    public let text: SecretValue

    /// Of the file, as of the `content` field.
    static let maxBytes = 64 * 1024

    /// Reads one byte more than the limit at most, however long the file is. Call it off the main thread: a
    /// file on another volume can take its time.
    public init(contentsOf url: URL) throws(VaultError) {
        var data = try Self.read(url)
        defer { data.resetBytes(in: 0..<data.count) }
        text = SecretValue(try Self.text(of: data))
        name = Self.fileName(of: url.lastPathComponent)
    }

    /// The size comes first, because of a longer file only the start was read.
    static func text(of data: Data) throws(VaultError) -> String {
        guard data.count <= maxBytes else { throw .invalidInput("A file item holds at most 64 KB.") }
        // The byte order mark says how to read the file and is no part of the text.
        let bytes = data.starts(with: [0xEF, 0xBB, 0xBF]) ? data.dropFirst(3) : data
        guard !bytes.isEmpty else { throw .invalidInput("This file is empty.") }
        // The decoder puts another character in the place of what isn't UTF-8. The bytes then differ.
        let text = String(decoding: bytes, as: UTF8.self)
        guard !bytes.contains(0), text.utf8.elementsEqual(bytes) else {
            throw .invalidInput("A file item holds text. This file isn’t UTF-8 text.")
        }
        return text
    }

    static func fileName(of lastPathComponent: String) -> String? {
        (try? CredentialKind.file.validated(lastPathComponent, for: "filename")) ?? nil
    }

    private static func read(_ url: URL) throws(VaultError) -> Data {
        let url = url.resolvingSymlinksInPath()
        do {
            // Opening a pipe would wait for somebody to write to it, and a package is a folder.
            guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw CocoaError(.fileReadUnknown)
            }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            var data = Data(capacity: maxBytes + 1)
            while data.count <= maxBytes, var part = try handle.read(upToCount: maxBytes + 1 - data.count),
                  !part.isEmpty {
                data.append(part)
                part.resetBytes(in: 0..<part.count)
            }
            return data
        } catch {
            throw .invalidInput(isDenied(error) ? RelicCLIClient.noAccessSentence : "This file can’t be read.")
        }
    }

    /// What macOS answers after "Don't Allow" for a folder such as Documents. A file's own permissions give
    /// another code.
    private static func isDenied(_ error: any Error) -> Bool {
        let error = error as NSError
        let cause = error.userInfo[NSUnderlyingErrorKey] as? NSError ?? error
        return cause.domain == NSPOSIXErrorDomain && cause.code == Int(EPERM)
    }
}
