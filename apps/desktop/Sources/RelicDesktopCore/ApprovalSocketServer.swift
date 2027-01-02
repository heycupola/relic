import Darwin
import Foundation

public struct IncomingApproval: Equatable, Sendable {
    public let id: String
    public let subject: ApprovalSubject

    public init(id: String, subject: ApprovalSubject) {
        self.id = id
        self.subject = subject
    }
}

/// Lets the UI answer one connection exactly once. A client disconnect or deadline cancels it.
public final class ApprovalResponder: @unchecked Sendable {
    private let lock = NSLock()
    private let semaphore = DispatchSemaphore(value: 0)
    private var decision: ApprovalDecision?
    private var cancelled = false
    private var onCancel: (@Sendable () -> Void)?

    public init() {}

    public func respond(_ decision: ApprovalDecision) {
        lock.lock()
        guard self.decision == nil, !cancelled else {
            lock.unlock()
            return
        }
        self.decision = decision
        lock.unlock()
        semaphore.signal()
    }

    public func setOnCancel(_ handler: (@Sendable () -> Void)?) {
        lock.lock()
        if cancelled {
            lock.unlock()
            handler?()
            return
        }
        onCancel = handler
        lock.unlock()
    }

    func cancel() {
        lock.lock()
        guard decision == nil, !cancelled else {
            lock.unlock()
            return
        }
        cancelled = true
        let handler = onCancel
        onCancel = nil
        lock.unlock()
        semaphore.signal()
        handler?()
    }

    func wait(timeout: TimeInterval) -> Bool {
        semaphore.wait(timeout: .now() + timeout) == .success
    }

    func result() -> ApprovalDecision? {
        lock.lock()
        defer { lock.unlock() }
        return cancelled ? nil : decision
    }
}

/// A Unix-domain server for the CLI's approval requests. The directory is restricted to the
/// current user, the socket lives inside it, and a random per-launch token authenticates
/// clients and signs every decision.
///
/// It takes two messages. An `approval` (version 1, or 3 with settings) goes to the handler, which asks a person. A `consent`
/// (version 2) is answered at once from the tickets, and never brings anything on screen.
public final class ApprovalSocketServer: @unchecked Sendable {
    public struct Configuration: Sendable {
        public var directory: URL
        public var maxConnections: Int
        public var requestReadTimeout: TimeInterval

        public init(
            directory: URL = ApprovalPaths.defaultDirectory(),
            maxConnections: Int = 16,
            requestReadTimeout: TimeInterval = 5
        ) {
            self.directory = directory
            self.maxConnections = maxConnections
            self.requestReadTimeout = requestReadTimeout
        }
    }

    public enum StartError: Error, Equatable, Sendable {
        case unsafeDirectory(String)
        case pathTooLong
        case socketFailed(String)
        case tokenFailed(String)
    }

    public typealias Handler = @Sendable (IncomingApproval, ApprovalResponder) -> Void

    private let configuration: Configuration
    private let tickets: ConsentTickets?
    private let handler: Handler
    private let lock = NSLock()
    private var listenFD: Int32 = -1
    private var running = false
    private var token: String?
    private var socketInode: ino_t?
    private var activeConnections: Set<Int32> = []
    private var consentsInProgress: Set<String> = []

    /// Without `tickets` every consent is refused as unsupported.
    public init(
        configuration: Configuration = Configuration(),
        tickets: ConsentTickets? = nil,
        handler: @escaping Handler
    ) {
        self.configuration = configuration
        self.tickets = tickets
        self.handler = handler
    }

    public var socketPath: String {
        ApprovalPaths.socketPath(in: configuration.directory)
    }

    public var tokenPath: String {
        ApprovalPaths.tokenPath(in: configuration.directory)
    }

    public var isRunning: Bool {
        lock.lock()
        defer { lock.unlock() }
        return running
    }

    public var currentToken: String? {
        lock.lock()
        defer { lock.unlock() }
        return token
    }

    public func start() throws {
        try prepareDirectory()

        let socketPath = socketPath
        let tokenPath = tokenPath
        try removeStaleSocket(at: socketPath)
        try checkTokenPath(at: tokenPath)

        let fd = try makeListeningSocket(at: socketPath)
        let newToken = ApprovalCrypto.randomToken()
        do {
            try writeToken(newToken, to: tokenPath)
        } catch {
            close(fd)
            unlink(socketPath)
            throw error
        }
        var socketInfo = stat()
        let inode = lstat(socketPath, &socketInfo) == 0 ? socketInfo.st_ino : nil

        lock.lock()
        listenFD = fd
        token = newToken
        socketInode = inode
        running = true
        lock.unlock()

        Thread.detachNewThread { [weak self] in
            self?.acceptLoop()
        }
    }

    public func stop() {
        lock.lock()
        guard running || listenFD >= 0 else {
            lock.unlock()
            return
        }
        running = false
        let fd = listenFD
        listenFD = -1
        let connections = activeConnections
        let ownedToken = token
        let ownedInode = socketInode
        token = nil
        socketInode = nil
        lock.unlock()

        if fd >= 0 {
            shutdown(fd, SHUT_RDWR)
            close(fd)
        }
        for connection in connections {
            shutdown(connection, SHUT_RDWR)
        }
        // Only remove files this instance created; another copy of the app may have replaced them.
        var info = stat()
        if let ownedInode, lstat(socketPath, &info) == 0, info.st_ino == ownedInode {
            unlink(socketPath)
        }
        if let ownedToken,
           let contents = try? String(contentsOfFile: tokenPath, encoding: .utf8),
           contents.trimmingCharacters(in: .whitespacesAndNewlines) == ownedToken {
            unlink(tokenPath)
        }
    }

    // MARK: Setup

    private func prepareDirectory() throws {
        let directory = configuration.directory
        do {
            try FileManager.default.createDirectory(
                at: directory,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700]
            )
        } catch {
            throw StartError.unsafeDirectory("Could not create the approval directory.")
        }

        var info = stat()
        guard lstat(directory.path, &info) == 0 else {
            throw StartError.unsafeDirectory("The approval directory is unavailable.")
        }
        guard (info.st_mode & S_IFMT) == S_IFDIR else {
            throw StartError.unsafeDirectory("The approval path is not a directory.")
        }
        guard info.st_uid == getuid() else {
            throw StartError.unsafeDirectory("The approval directory is owned by another user.")
        }
        if (info.st_mode & 0o077) != 0 {
            guard chmod(directory.path, 0o700) == 0 else {
                throw StartError.unsafeDirectory("The approval directory could not be made private.")
            }
        }

        // The parent (the CLI config directory) must not let other users swap the leaf.
        let parentURL = directory.deletingLastPathComponent()
        var parentInfo = stat()
        if lstat(parentURL.path, &parentInfo) == 0 {
            var parentPath = parentURL.path
            if (parentInfo.st_mode & S_IFMT) == S_IFLNK {
                guard let resolved = realpath(parentURL.path, nil) else {
                    throw StartError.unsafeDirectory("The approval parent directory is unavailable.")
                }
                parentPath = String(cString: resolved)
                free(resolved)
                guard lstat(parentPath, &parentInfo) == 0 else {
                    throw StartError.unsafeDirectory("The approval parent directory is unavailable.")
                }
            }
            guard (parentInfo.st_mode & S_IFMT) == S_IFDIR, parentInfo.st_uid == getuid() else {
                throw StartError.unsafeDirectory("The approval parent directory is not trusted.")
            }
            if (parentInfo.st_mode & 0o022) != 0 {
                guard chmod(parentPath, 0o700) == 0 else {
                    throw StartError.unsafeDirectory("The approval parent directory is writable by others.")
                }
            }
        }
    }

    private func removeStaleSocket(at path: String) throws {
        var info = stat()
        guard lstat(path, &info) == 0 else { return }
        guard (info.st_mode & S_IFMT) == S_IFSOCK, info.st_uid == getuid() else {
            throw StartError.unsafeDirectory("The approval socket path is occupied by another file.")
        }
        guard unlink(path) == 0 else {
            throw StartError.socketFailed("The old approval socket could not be removed.")
        }
    }

    private func checkTokenPath(at path: String) throws {
        var info = stat()
        guard lstat(path, &info) == 0 else { return }
        guard (info.st_mode & S_IFMT) == S_IFREG, info.st_uid == getuid() else {
            throw StartError.unsafeDirectory("The approval token path is occupied by another file.")
        }
    }

    private func makeListeningSocket(at path: String) throws -> Int32 {
        var address = sockaddr_un()
        let pathBytes = Array(path.utf8)
        let capacity = MemoryLayout.size(ofValue: address.sun_path)
        guard pathBytes.count < capacity else {
            throw StartError.pathTooLong
        }
        address.sun_family = sa_family_t(AF_UNIX)
        #if os(macOS)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        #endif
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            raw.copyBytes(from: pathBytes)
            raw[pathBytes.count] = 0
        }

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw StartError.socketFailed("Could not create the approval socket.")
        }
        var one: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))

        let length = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
                bind(fd, sockaddrPointer, length)
            }
        }
        guard bound == 0 else {
            let code = errno
            close(fd)
            throw StartError.socketFailed("Could not bind the approval socket (errno \(code)).")
        }
        guard chmod(path, 0o600) == 0 else {
            let code = errno
            close(fd)
            unlink(path)
            throw StartError.socketFailed("Could not restrict the approval socket (errno \(code)).")
        }
        guard listen(fd, 8) == 0 else {
            let code = errno
            close(fd)
            unlink(path)
            throw StartError.socketFailed("Could not listen on the approval socket (errno \(code)).")
        }
        return fd
    }

    private func writeToken(_ token: String, to path: String) throws {
        let directory = (path as NSString).deletingLastPathComponent
        let temp = (directory as NSString).appendingPathComponent(
            ".token-\(getpid())-\(UUID().uuidString)"
        )
        let fd = open(temp, O_WRONLY | O_CREAT | O_EXCL, 0o600)
        guard fd >= 0 else {
            throw StartError.tokenFailed("Could not create the approval token.")
        }
        let data = Data((token + "\n").utf8)
        var failure = false
        data.withUnsafeBytes { raw in
            var written = 0
            while written < raw.count {
                let count = write(fd, raw.baseAddress!.advanced(by: written), raw.count - written)
                if count <= 0 {
                    if count < 0 && errno == EINTR { continue }
                    failure = true
                    break
                }
                written += count
            }
        }
        close(fd)
        guard !failure else {
            unlink(temp)
            throw StartError.tokenFailed("Could not write the approval token.")
        }
        guard rename(temp, path) == 0 else {
            unlink(temp)
            throw StartError.tokenFailed("Could not install the approval token.")
        }
        chmod(path, 0o600)
    }

    // MARK: Connections

    private func acceptLoop() {
        while true {
            lock.lock()
            let fd = listenFD
            let isRunning = running
            lock.unlock()
            guard isRunning, fd >= 0 else { return }

            var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ready = poll(&descriptor, 1, 200)
            if ready < 0 {
                if errno == EINTR { continue }
                return
            }
            if ready == 0 { continue }
            if (descriptor.revents & Int16(POLLIN)) == 0 {
                if (descriptor.revents & Int16(POLLERR | POLLHUP | POLLNVAL)) != 0 {
                    return
                }
                continue
            }

            var address = sockaddr_un()
            var length = socklen_t(MemoryLayout<sockaddr_un>.size)
            let client = withUnsafeMutablePointer(to: &address) { pointer in
                pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockaddrPointer in
                    accept(fd, sockaddrPointer, &length)
                }
            }
            if client < 0 {
                if errno == EINTR { continue }
                lock.lock()
                let stillRunning = running
                lock.unlock()
                if !stillRunning { return }
                continue
            }
            var one: Int32 = 1
            setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))

            lock.lock()
            let canAccept = running && activeConnections.count < configuration.maxConnections
            if canAccept {
                activeConnections.insert(client)
            }
            lock.unlock()
            guard canAccept else {
                close(client)
                continue
            }
            Thread.detachNewThread { [weak self] in
                self?.handleConnection(client)
            }
        }
    }

    private func handleConnection(_ fd: Int32) {
        defer {
            close(fd)
            lock.lock()
            activeConnections.remove(fd)
            lock.unlock()
        }

        guard let line = readRequestLine(fd), let head = try? JSONDecoder().decode(MessageHead.self, from: line)
        else { return }
        switch (head.v, head.type) {
        case (ApprovalProtocol.version, "approval"), (ApprovalProtocol.settingsVersion, "approval"):
            answerApproval(fd, line, as: ApprovalWireRequest.self) { .run(try $0.validated(token: $1)) }
        case (ApprovalProtocol.passVersion, PassWireRequest.type):
            answerApproval(fd, line, as: PassWireRequest.self) { .pass(try $0.validated(token: $1)) }
        case (ConsentProtocol.version, ConsentProtocol.requestType): answerConsent(fd, line)
        default: return
        }
    }

    private struct MessageHead: Decodable {
        let v: Int
        let type: String
    }

    private func answerApproval<Wire: ApprovalWire>(
        _ fd: Int32,
        _ line: Data,
        as type: Wire.Type,
        validate: (Wire, String) throws -> ApprovalSubject
    ) {
        // The limit includes the line's end.
        guard line.count < ApprovalProtocol.maxMessageBytes,
              let wire = try? JSONDecoder().decode(type, from: line),
              let expectedToken = currentToken
        else { return }

        let subject: ApprovalSubject
        do {
            subject = try validate(wire, expectedToken)
        } catch ApprovalProtocolError.wrongToken {
            // Do not give a caller without the token any response at all.
            return
        } catch {
            sendLine(ApprovalWireResponse(id: wire.id, decision: .invalid, token: expectedToken, version: wire.v), to: fd)
            return
        }

        let responder = ApprovalResponder()
        let incoming = IncomingApproval(id: wire.id, subject: subject)
        handler(incoming, responder)

        let deadline = Date().addingTimeInterval(min(subject.timeoutInterval, 600) + 0.5)
        var decision: ApprovalDecision?
        while true {
            if responder.wait(timeout: 0.1) {
                decision = responder.result()
                break
            }
            if isPeerClosed(fd) {
                responder.cancel()
                return
            }
            if Date() >= deadline {
                responder.cancel()
                decision = .timeout
                break
            }
        }
        guard let decision else { return }
        sendLine(ApprovalWireResponse(id: wire.id, decision: decision, token: expectedToken, version: wire.v), to: fd)
    }

    private func answerConsent(_ fd: Int32, _ line: Data) {
        // No answer for a caller without the token. The CLI then reads the token file again, which is how it
        // recovers after the app was started anew.
        guard let token = currentToken, let request = ConsentWireRequest(line: line), request.isAuthentic(token: token)
        else { return }
        guard beginConsent(request.id) else {
            sendLine(ConsentWireResponse(to: request, decision: .invalid, token: token), to: fd)
            return
        }
        defer { endConsent(request.id) }
        let decision = tickets?.decide(ticketDigest: ConsentCrypto.digest(request.ticket), action: request.action,
                                       processID: peerProcessID(fd)) ?? .unsupported
        sendLine(ConsentWireResponse(to: request, decision: decision, token: token), to: fd)
    }

    /// False when another connection is being answered under this ID.
    func beginConsent(_ id: String) -> Bool {
        lock.withLock { consentsInProgress.insert(id).inserted }
    }

    func endConsent(_ id: String) {
        lock.withLock { _ = consentsInProgress.remove(id) }
    }

    /// The process at the other end, from the kernel. Nil when it can't be told.
    private func peerProcessID(_ fd: Int32) -> Int32? {
        var processID: pid_t = 0
        var length = socklen_t(MemoryLayout<pid_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &processID, &length) == 0, processID > 0 else { return nil }
        return processID
    }

    /// One line without its end. The limit is the consent's, because only the whole line says what it is.
    private func readRequestLine(_ fd: Int32) -> Data? {
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 64 * 1024)
        let deadline = Date().addingTimeInterval(configuration.requestReadTimeout)
        while buffer.count < ConsentProtocol.maxMessageBytes {
            let remaining = deadline.timeIntervalSinceNow
            guard remaining > 0 else { return nil }
            var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ready = poll(&descriptor, 1, Int32(max(1, min(remaining, 1) * 1_000)))
            if ready < 0 {
                if errno == EINTR { continue }
                return nil
            }
            if ready == 0 { continue }
            guard (descriptor.revents & Int16(POLLIN)) != 0 else { return nil }
            let received = recv(fd, &chunk, chunk.count, 0)
            guard received > 0 else { return nil }
            // Only the new part: a long line comes in many.
            if let newline = chunk[0..<received].firstIndex(of: 0x0a) {
                buffer.append(contentsOf: chunk[0..<newline])
                return buffer.count < ConsentProtocol.maxMessageBytes ? buffer : nil
            }
            buffer.append(contentsOf: chunk[0..<received])
        }
        return nil
    }

    private func isPeerClosed(_ fd: Int32) -> Bool {
        var byte: UInt8 = 0
        let received = recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT)
        if received == 0 { return true }
        if received < 0 {
            return errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR
        }
        return false
    }

    private func sendLine(_ response: some Encodable, to fd: Int32) {
        guard var data = try? JSONEncoder().encode(response) else { return }
        data.append(0x0a)
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < raw.count {
                let count = send(fd, base.advanced(by: sent), raw.count - sent, 0)
                if count <= 0 {
                    if count < 0 && errno == EINTR { continue }
                    break
                }
                sent += count
            }
        }
    }
}
