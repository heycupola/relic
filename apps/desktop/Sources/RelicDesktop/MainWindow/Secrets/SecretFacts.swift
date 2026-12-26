import RelicDesktopCore
import SwiftUI

/// What the list knows about a secret besides its key: scope, type, date and rotation. A row is
/// there only when it has something to say.
struct SecretFacts: View {
    let context: SecretContext
    let now: Date

    @Environment(\.colorScheme) private var colorScheme

    /// Whether the group has a row. Without one the group is left out.
    static func hasRows(for context: SecretContext) -> Bool {
        let secret = context.secret
        return secret.scope != nil || secret.details != nil || rotation(of: context, now: Date()) != nil
    }

    var body: some View {
        let secret = context.secret
        if let scope = secret.scope {
            LabeledContent("Scope") {
                Text(scope.title)
                    .foregroundStyle(.secondary)
            }
        }
        if let details = secret.details {
            // Text is the normal case and has no row.
            if let type = details.valueType.title {
                LabeledContent("Type") {
                    Text(type)
                        .foregroundStyle(.secondary)
                }
            }
            LabeledContent("Modified") {
                Text(VaultFormat.modified(details.updatedAt))
                    .foregroundStyle(.secondary)
            }
            // Only a CLI that reports the person's email has this row.
            if let email = details.updatedByEmail {
                LabeledContent("Modified by") {
                    Text(verbatim: email)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .help(email)
                }
            }
        }
        if let rotation = Self.rotation(of: context, now: now) {
            rotationRow(rotation)
        }
    }

    private struct Rotation {
        let value: String
        var symbol: String?
        var tone = ExpiryText.Tone.quiet
        let spoken: String
    }

    /// The report's words, or the policy alone when the report didn't load.
    private static func rotation(of context: SecretContext, now: Date) -> Rotation? {
        if let state = context.secret.rotation {
            let text = RotationText(state, environment: context.environment.name.display, now: now)
            guard let value = text.factsValue, let spoken = text.spokenFacts else { return nil }
            return Rotation(value: value, symbol: text.symbol, tone: text.tone, spoken: spoken)
        }
        guard let policy = RotationText.policyOnly(secret: context.secret, environment: context.environment) else {
            return nil
        }
        return Rotation(value: policy, spoken: "Rotation, \(policy.lowercased())")
    }

    private func rotationRow(_ rotation: Rotation) -> some View {
        LabeledContent("Rotation") {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                if let symbol = rotation.symbol {
                    Image(systemName: symbol)
                }
                Text(rotation.value)
                    .multilineTextAlignment(.trailing)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(rotation.tone.color(for: colorScheme))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: rotation.spoken))
    }
}

extension SecretScope {
    var title: String {
        switch self {
        case .shared: "Shared"
        case .server: "Server"
        case .client: "Client"
        }
    }
}

private extension SecretValueType {
    /// Nil for text, which is what a value is unless something says otherwise.
    var title: String? {
        switch self {
        case .string: nil
        case .number: "Number"
        case .boolean: "True or false"
        }
    }
}
