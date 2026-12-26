import Foundation
import RelicDesktopCore

/// How a secret's rotation state reads in the secrets list, in the secret's facts and on the
/// project's page. The day words are the same in all three.
@MainActor
struct RotationText {
    let tone: ExpiryText.Tone
    let symbol: String?
    /// "11 days overdue", "due in 3 days", "due tomorrow", "due today". Nil when nothing is due.
    let duePhrase: String?
    /// The value of the "Rotation" row. Nil when no policy applies.
    let factsValue: String?

    /// The second line of a row in the secrets list.
    var rowText: String? {
        duePhrase.map { "Rotation \($0)" }
    }

    /// What VoiceOver says for the "Rotation" row.
    var spokenFacts: String? {
        factsValue.map { "Rotation, " + $0.replacingOccurrences(of: " · ", with: ", ").lowercased() }
    }

    /// `environment` is the name that stands in parentheses when the policy is the environment's.
    init(_ rotation: SecretRotation, environment: String, now: Date) {
        let policy = rotation.rotateEveryDays.map { days in
            "every \(Plural.count(days, "day"))" + (rotation.policySource == .environment ? " (\(environment))" : "")
        }
        switch rotation.status {
        case .overdue, .dueSoon:
            let phrase = Self.duePhrase(rotation, now: now)
            tone = rotation.status == .overdue ? .error : .warning
            symbol = rotation.status == .overdue ? "exclamationmark.circle" : "clock"
            duePhrase = phrase
            factsValue = [Self.capitalized(phrase), policy].compactMap { $0 }.joined(separator: " · ")
        case .ok:
            tone = .quiet
            symbol = nil
            duePhrase = nil
            let due = rotation.dueAt.map { "due \(VaultFormat.day($0))" }
            factsValue = policy.map { [Self.capitalized($0), due].compactMap { $0 }.joined(separator: " · ") }
        case .noPolicy:
            tone = .quiet
            symbol = nil
            duePhrase = nil
            factsValue = nil
        }
    }

    /// For a secret whose report didn't load: the policy that the list or the project knows.
    static func policyOnly(secret: ProjectSecret, environment: ProjectEnvironment) -> String? {
        if let days = secret.details?.rotateEveryDays { return "Every \(Plural.count(days, "day"))" }
        if let days = environment.rotateEveryDays {
            return "Every \(Plural.count(days, "day")) (\(environment.name.display))"
        }
        return nil
    }

    /// Whole calendar days to the due date. Without a date, the age against the policy.
    private static func duePhrase(_ rotation: SecretRotation, now: Date) -> String {
        let days = rotation.daysUntilDue(now: now) ?? rotation.rotateEveryDays.map { $0 - rotation.ageDays }
        guard let days else { return rotation.status == .overdue ? "overdue" : "due soon" }
        switch days {
        case ..<0: return "\(Plural.count(-days, "day")) overdue"
        case 0: return "due today"
        case 1: return "due tomorrow"
        default: return "due in \(Plural.count(days, "day"))"
        }
    }

    private static func capitalized(_ text: String) -> String {
        text.prefix(1).uppercased() + text.dropFirst()
    }
}
