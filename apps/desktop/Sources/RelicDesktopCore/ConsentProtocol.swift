import CryptoKit
import Foundation

/// Version 2 of the messages on the approval socket: the CLI asks whether a person at this Mac confirmed
/// exactly one action. Shared with apps/cli/lib/desktop-consent.ts, so keep the HMAC inputs in sync.
public enum ConsentProtocol {
    public static let version = 2
    static let requestType = "consent"
    static let responseType = "consent-decision"
    /// An environment can have 1,024 secrets, and the action names each one.
    public static let maxMessageBytes = 1024 * 1024
}

public enum ConsentDecision: String, CaseIterable, Sendable {
    case approve
    /// The ticket is unknown, used, too old, or another process's.
    case ticketRejected = "ticket-rejected"
    /// The ticket is good, and the action is not the one that the person confirmed.
    case changed
    case unsupported
    case invalid
    case busy
}

/// The CLI's question. `action` stays text, because both sides hash exactly these bytes.
struct ConsentWireRequest: Equatable, Sendable {
    let id: String
    let action: String
    let ticket: String
    let auth: String

    private struct Raw: Decodable {
        let v: Int
        let type: String
        let id: String
        let action: String
        let ticket: String
        let auth: String
    }

    /// Nil when anything is missing, unknown or misshapen.
    init?(line: Data) {
        let decoder = JSONDecoder()
        guard let fields = try? decoder.decode([String: AnyField].self, from: line),
              Set(fields.keys) == ["v", "type", "id", "action", "ticket", "auth"],
              let raw = try? decoder.decode(Raw.self, from: line),
              raw.v == ConsentProtocol.version, raw.type == ConsentProtocol.requestType,
              ConsentCrypto.isHex(raw.id, count: 32), ConsentCrypto.isHex(raw.ticket, count: 64),
              ConsentCrypto.isHex(raw.auth, count: 64)
        else { return nil }
        id = raw.id
        action = raw.action
        ticket = raw.ticket
        auth = raw.auth
    }

    /// Any value, for reading only the names of the fields.
    private struct AnyField: Decodable {
        init(from decoder: any Decoder) throws {}
    }

    /// Whether the sender knows the token.
    func isAuthentic(token: String) -> Bool {
        let expected = ConsentCrypto.auth(token: token, id: id, action: action, ticket: ticket)
        return ApprovalCrypto.constantTimeEqual(auth, expected)
    }
}

struct ConsentWireResponse: Encodable, Equatable, Sendable {
    let v = ConsentProtocol.version
    let type = ConsentProtocol.responseType
    let id: String
    let decision: String
    let mac: String

    init(to request: ConsentWireRequest, decision: ConsentDecision, token: String) {
        id = request.id
        self.decision = decision.rawValue
        mac = ConsentCrypto.mac(token: token, id: request.id, action: request.action, decision: decision.rawValue)
    }
}

enum ConsentCrypto {
    private static let prefix = "relic-desktop-consent-v2"

    /// Lowercase hex SHA-256: `D` of an action's text, `T` of a ticket's text.
    static func digest(_ text: String) -> String {
        ApprovalCrypto.hex(Array(SHA256.hash(data: Data(text.utf8))))
    }

    static func auth(token: String, id: String, action: String, ticket: String) -> String {
        authenticate("\(prefix)\nrequest\n\(id)\n\(digest(action))\n\(digest(ticket))", token)
    }

    static func mac(token: String, id: String, action: String, decision: String) -> String {
        authenticate("\(prefix)\ndecision\n\(id)\n\(digest(action))\n\(decision)", token)
    }

    static func isHex(_ text: String, count: Int) -> Bool {
        text.utf8.count == count && text.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }

    private static func authenticate(_ message: String, _ token: String) -> String {
        let key = SymmetricKey(data: Data(token.utf8))
        return ApprovalCrypto.hex(Array(HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: key)))
    }
}
