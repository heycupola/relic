import RelicDesktopCore
import SwiftUI

/// The lengths that "Generate" offers.
enum CredentialGenerator {
    static let lengths = [16, 20, 24, 32, 40, 48, 64, 96, 128]
}

/// The masked field of a credential's secret: the text, the eye that shows what was typed, and
/// for the field that can have a generated value "Generate" with what the generator uses. The text
/// lives in the form that owns the binding and nowhere else.
struct CredentialSecretField<Focus: Hashable>: View {
    let title: String
    /// The title in the middle of a sentence, such as "API key".
    let subject: String
    /// What stands in the empty field, such as "Unchanged".
    var prompt: String?
    @Binding var text: String
    @Binding var reveal: Bool
    /// Nil for a field that nobody would generate, such as the passphrase of a key.
    let options: Binding<SecretGenerator.Options>?
    let focus: FocusState<Focus?>.Binding
    let field: Focus
    let onGenerate: @MainActor () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Group {
                if reveal {
                    TextField(title, text: $text, prompt: promptText)
                        .font(.body.monospaced())
                        .autocorrectionDisabled()
                } else {
                    SecureField(title, text: $text, prompt: promptText)
                }
            }
            .focused(focus, equals: field)
            RevealButton(subject: subject, isRevealed: reveal) {
                reveal.toggle()
                focus.wrappedValue = field
            }
            if let options {
                generateMenu(options)
            }
        }
    }

    /// The button generates. Its menu holds what the generator uses.
    private func generateMenu(_ options: Binding<SecretGenerator.Options>) -> some View {
        Menu {
            Menu("Length") {
                Picker("Length", selection: options.length) {
                    ForEach(CredentialGenerator.lengths, id: \.self) { length in
                        Text(verbatim: "\(length) characters").tag(length)
                    }
                }
                .pickerStyle(.inline)
                .labelsHidden()
            }
            Divider()
            Toggle("Lowercase (a–z)", isOn: options.lowercase)
            Toggle("Uppercase (A–Z)", isOn: options.uppercase)
            Toggle("Digits (0–9)", isOn: options.digits)
            Toggle("Symbols", isOn: options.symbols)
            Toggle("Avoid look-alike characters", isOn: options.avoidAmbiguous)
        } label: {
            Text("Generate")
        } primaryAction: {
            onGenerate()
        }
        .controlSize(.small)
        .fixedSize()
        .help("Generate with the system random generator (⌘G)")
        .accessibilityLabel("Generate \(subject)")
    }

    private var promptText: Text? {
        prompt.map { Text(verbatim: $0) }
    }
}

/// The eye beside a hidden field, of one line or of several.
struct RevealButton: View {
    let subject: String
    let isRevealed: Bool
    let toggle: @MainActor () -> Void

    var body: some View {
        let title = isRevealed ? "Hide \(subject)" : "Show \(subject)"
        Button(action: toggle) {
            Image(systemName: isRevealed ? "eye.slash" : "eye")
        }
        .buttonStyle(.borderless)
        .help(title)
        .accessibilityLabel(title)
    }
}

extension SecretGenerator.GeneratorError {
    /// Why "Generate" made nothing, for the line under the form.
    var sentence: String {
        switch self {
        case .noCharacterClasses: "Turn on at least one character set."
        case .invalidLength: "Choose a longer length for the selected character sets."
        case .randomSourceFailed: "The system random generator is unavailable."
        }
    }
}
