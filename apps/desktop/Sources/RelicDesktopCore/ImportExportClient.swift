import Foundation

/// `import` and `export`. The app gives the CLI a path and never opens the file itself.
extension RelicCLIClient {
    static let emptyValueSentence = "A key in the file has no value. Give it a value or remove its line, then import again."
    static let noAccessSentence = "macOS didn’t allow access to this file. Check Files and Folders for Relic Desktop under Privacy & Security in System Settings."

    public func importPlan(of path: String, into place: EnvironmentPlace) async throws -> ImportPlan {
        let arguments = try ProjectArguments.importPlan(of: path, into: place)
        let result: CommandResult
        do {
            result = try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 5),
                                       outputLimit: limits.importOutputLimit)
        } catch VaultError.outputTooLarge {
            throw Self.tooManyEntries
        }
        guard result.status == 0 else {
            throw Self.withoutIDs(Self.failure(of: result) { error in Self.fileFailure(error.message) })
        }
        do {
            return try ImportDecoder.decodePlan(result.stdout, expecting: place, maxBytes: limits.importOutputLimit)
        } catch .tooManyItems {
            throw Self.tooManyEntries
        } catch {
            throw VaultError.invalidOutput
        }
    }

    public func importSecrets(from path: String, into place: EnvironmentPlace,
                              existing: ExistingSecrets?) async throws -> ImportResult {
        let arguments = try ProjectArguments.importSecrets(from: path, into: place, existing: existing)
        let result = try await started {
            // One request more for each 100 secrets, and an environment holds 1,024.
            try await execute(arguments: arguments, input: nil, timeout: limits.timeout(requests: 5 + 11),
                              outputLimit: limits.importOutputLimit)
        }
        do {
            try requireChange(result, formCodes: Self.formCodes, naming: Self.importRefusal)
        } catch let error as VaultError {
            throw Self.withoutIDs(error)
        }
        guard let report = try? ImportDecoder.decodeResult(result.stdout, expecting: place, maxBytes: limits.importOutputLimit)
        else { throw VaultError.outcomeUnknown }
        return report
    }

    public func exportSecrets(of place: EnvironmentPlace, as format: ExportFormat, to path: String,
                              locations: Int) async throws -> ExportReport {
        let arguments = try ProjectArguments.exportSecrets(of: place, as: format, to: path)
        var result = try await execute(arguments: arguments, input: nil,
                                       timeout: limits.timeout(requests: 3 + max(1, locations)),
                                       outputLimit: limits.exportOutputLimit)
        // Nothing belongs there, so anything could be a value. The output gets no second name, as in `secretValue`.
        defer { result.stdout.resetBytes(in: 0..<result.stdout.count) }
        guard result.status != 0 else {
            guard result.stdout.isEmpty else { throw VaultError.invalidOutput }
            return ExportReport(repeatsKeys: format == .dotenv && Self.warnsOfRepeatedKeys(result.stderr))
        }
        throw Self.withoutIDs(Self.exportFailure(result))
    }

    /// Whether the CLI warned. The line goes on with the keys, and nothing here takes them.
    static func warnsOfRepeatedKeys(_ stderr: Data) -> Bool {
        String(decoding: stderr, as: UTF8.self).split(whereSeparator: \.isNewline).contains { line in
            // The symbol, which is another one where the terminal has no Unicode.
            line.drop { !$0.isLetter }.hasPrefix("These keys appear more than once")
        }
    }

    /// With `--json` the CLI says why on stdout. A `.env` export has only the text on stderr, between its
    /// progress and warnings that name keys, so only the line that the CLI marks as its error is read.
    static func exportFailure(_ result: CommandResult) -> VaultError {
        if jsonError(result.stdout) != nil {
            return failure(of: result) { error in fileFailure(error.message) }
        }
        guard let sentence = markedError(in: result.stderr) else { return .commandFailed(status: result.status, detail: nil) }
        return fileFailure(sentence) ?? classifyFailure(status: result.status, stderr: Data(sentence.utf8))
    }

    /// The last line with the CLI's error symbol, or the one that its option parser prints.
    static func markedError(in stderr: Data) -> String? {
        let lines = String(decoding: stderr, as: UTF8.self).split(whereSeparator: \.isNewline)
        for mark in ["✖ ", "× "] {
            if let line = lines.last(where: { $0.hasPrefix(mark) }) { return String(line.dropFirst(mark.count)) }
        }
        // CLI 0.16.1 marks nothing and looks for an environment only by its name. `ProjectStore` tells that from
        // an environment that is gone.
        let isUnknownID = { (line: Substring) in line.hasPrefix("Environment \"") && line.contains("\" not found. Available: ") }
        return lines.last { $0.lowercased().hasPrefix("error: ") || isUnknownID($0) }.map { String($0) }
    }

    private static func importRefusal(_ error: ErrorBody) -> VaultError? {
        switch error.code {
        case "invalid_option" where error.message.hasSuffix("Re-run with --overwrite or --skip-existing."):
            return .reviewChanged
        case "failed" where error.message == "Import failed: data must be a non-empty string":
            return .invalidInput(emptyValueSentence)
        case "failed" where error.message.hasPrefix("Import stopped after "):
            // A part is in, whatever stopped the rest. The cause must not decide what this is.
            return .commandFailed(status: 1, detail: OutputSanitizer.summary(Data(error.message.utf8)))
        default:
            return fileFailure(error.message)
        }
    }

    /// What the system said about the file, without its path. A path can have any words in it, also the ones
    /// that `classifyFailure` looks for, and the sanitizer takes a long one for a token.
    static func fileFailure(_ message: String) -> VaultError? {
        if message.hasPrefix("File not found: ") { return .commandFailed(status: 1, detail: "File not found.") }
        // "ENOENT: no such file or directory, open '/x'", and what `rm` says: "Path is a directory: rm returned
        // EISDIR (is a directory) /x".
        let reason: String
        if let match = message.prefixMatch(of: #/(E[A-Z0-9]{2,}): ([^,\n]+)/#) {
            reason = "\(match.output.1): \(match.output.2)"
        } else if let match = message.firstMatch(of: #/ returned (E[A-Z0-9]{2,}) \(([^)\n]+)\)/#) {
            reason = "\(match.output.1): \(match.output.2)"
        } else {
            return nil
        }
        // What macOS answers after "Don't Allow" for a folder such as Documents. The CLI is a part of the app there.
        if reason.hasPrefix("EPERM: ") { return .commandFailed(status: 1, detail: noAccessSentence) }
        return .commandFailed(status: 1, detail: OutputSanitizer.summary(Data(reason.utf8)))
    }

    /// The CLI repeats the ID that it was given.
    private static func withoutIDs(_ error: VaultError) -> VaultError {
        switch error {
        case .notFound(let object, _) where object == .environment || object == .folder: .notFound(object, detail: nil)
        default: error
        }
    }

    private static let tooManyEntries = VaultError.invalidInput(
        "This file has too many entries to import. An environment holds up to 1,024 secrets.")
}
