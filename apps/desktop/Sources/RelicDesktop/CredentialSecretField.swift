import RelicDesktopCore
import SwiftUI

/// The lengths that "Generate" offers.
enum CredentialGenerator {
    static let lengths = [16, 20, 24, 32, 40, 48, 64, 96, 128]
}

/// The masked field of a credential's secret: the text, the eye that shows what was typed, and
/// "Generate" with what the generator uses. New Credential and the edit sheet of a vault item
/// have the same one. The text lives in the form that owns the binding and nowhere else.
struct CredentialSecretField<Focus: Hashable>: View {
    let title: String
    /// What stands in the empty field, such as "Unchanged".
    var prompt: String?
    @Binding var text: String
    @Binding var reveal: Bool
    @Binding var options: SecretGenerator.Options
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
            Button {
                reveal.toggle()
                focus.wrappedValue = field
            } label: {
                Image(systemName: reveal ? "eye.slash" : "eye")
            }
            .buttonStyle(.borderless)
            .help(reveal ? "Hide \(title.lowercased())" : "Show \(title.lowercased())")
            .accessibilityLabel(reveal ? "Hide \(title.lowercased())" : "Show \(title.lowercased())")
            // The button generates. Its menu holds what the generator uses.
            Menu {
                Menu("Length") {
                    Picker("Length", selection: $options.length) {
                        ForEach(CredentialGenerator.lengths, id: \.self) { length in
                            Text(verbatim: "\(length) characters").tag(length)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Divider()
                Toggle("Lowercase (a–z)", isOn: $options.lowercase)
                Toggle("Uppercase (A–Z)", isOn: $options.uppercase)
                Toggle("Digits (0–9)", isOn: $options.digits)
                Toggle("Symbols", isOn: $options.symbols)
                Toggle("Avoid look-alike characters", isOn: $options.avoidAmbiguous)
            } label: {
                Text("Generate")
            } primaryAction: {
                onGenerate()
            }
            .controlSize(.small)
            .fixedSize()
            .help("Generate with the system random generator (⌘G)")
            .accessibilityLabel("Generate \(title.lowercased())")
        }
    }

    private var promptText: Text? {
        prompt.map { Text(verbatim: $0) }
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
