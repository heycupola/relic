import Darwin
import Foundation

/// The one-time tickets for actions that a person just confirmed. The app hands a ticket to the CLI
/// process that it started, and that process shows it with the action that it is about to do.
///
/// In memory only. The store never keeps a ticket's text, only its SHA-256.
public final class ConsentTickets: @unchecked Sendable {
    /// Changes with every `removeAll()`. A command that was started before a lock can't get a ticket after it.
    struct Round: Equatable, Sendable {
        fileprivate var number = 0
    }

    private struct Ticket {
        let action: ConsentAction
        let processID: Int32
        let end: ContinuousClock.Instant
    }

    private let random: any RandomByteSource
    private let now: @Sendable () -> ContinuousClock.Instant
    private let lock = NSLock()
    private var tickets: [String: Ticket] = [:]
    private var current = Round()

    public init(random: any RandomByteSource = SystemRandomSource(),
                now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) {
        self.random = random
        self.now = now
    }

    var round: Round { lock.withLock { current } }
    var count: Int { lock.withLock { tickets.count } }

    /// Returns a new ticket: 32 random bytes as lowercase hex. Nil when there are no random bytes, or when
    /// all tickets were removed since `round`.
    func issue(for action: ConsentAction, processID: Int32, validFor seconds: TimeInterval,
               in round: Round? = nil) -> String? {
        var bytes = [UInt8](repeating: 0, count: 32)
        defer { bytes.withUnsafeMutableBytes { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) } }
        guard (try? bytes.withUnsafeMutableBytes { try random.fill($0) }) != nil else { return nil }
        let ticket = ApprovalCrypto.hex(bytes)
        let now = now()
        return lock.withLock {
            guard round == nil || round == current else { return nil }
            tickets = tickets.filter { $0.value.end > now }
            tickets[ConsentCrypto.digest(ticket)] = Ticket(action: action, processID: processID,
                                                           end: now + .seconds(seconds))
            return ticket
        }
    }

    /// Answers the process `processID`, which showed the ticket with this digest and wants to do `action`.
    /// The ticket is gone after this, whatever the answer. A nil process ID is one that couldn't be read.
    func decide(ticketDigest: String, action text: String, processID: Int32?) -> ConsentDecision {
        guard let ticket = lock.withLock({ tickets.removeValue(forKey: ticketDigest) }),
              ticket.end > now(), ticket.processID == processID
        else { return .ticketRejected }
        do {
            return try ConsentAction(text: text) == ticket.action ? .approve : .changed
        } catch {
            return error == .unknownKind ? .unsupported : .invalid
        }
    }

    /// For a command that ended without using its ticket.
    func remove(ticketDigest: String) {
        lock.withLock { _ = tickets.removeValue(forKey: ticketDigest) }
    }

    /// On lock and on quit.
    public func removeAll() {
        lock.withLock {
            tickets = [:]
            current.number += 1
        }
    }
}
