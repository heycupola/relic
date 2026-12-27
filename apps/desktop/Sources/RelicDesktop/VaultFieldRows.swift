import RelicDesktopCore
import SwiftUI

/// What has the keyboard in the form of a vault item. An editor of several lines isn't here: it is
/// a view of its own, and the draft knows it.
enum VaultFormField: Hashable {
    case name
    case line(String)
}

/// The rows of one kind's fields. New Credential and Edit have the same ones, under their "Name".
struct VaultFieldRows: View {
    enum Purpose: Equatable {
        case create
        /// With the names of the fields that the item has. Empty while nobody knows them.
        case edit(present: [String])
    }

    let draft: VaultItemDraft
    let purpose: Purpose
    let focus: FocusState<VaultFormField?>.Binding
    /// The editor that has the keyboard when the form opens.
    var openingEditor: String?
    /// Nil where no panel can open. A file's text is pasted there.
    var chooseFile: (@MainActor () -> Void)?
    let onGenerate: @MainActor () -> Void

    /// A row of its own for each kind: two kinds can have a field of the same name, and an editor
    /// belongs to the draft that it was made for.
    private struct Row: Identifiable {
        let id: String
        let field: VaultField
    }

    private var rows: [Row] {
        draft.kind.fields.map { Row(id: "\(draft.kind.rawValue).\($0.name)", field: $0) }
    }

    var body: some View {
        ForEach(rows) { row in
            if let chooseFile, draft.kind == .file, row.field.name == "filename" {
                LabeledContent("From disk") {
                    Button("Choose File…", action: chooseFile)
                }
            }
            if canRemove(row.field) {
                removableRow(row.field)
            } else {
                control(row.field)
            }
        }
    }

    // MARK: Removing

    private func canRemove(_ field: VaultField) -> Bool {
        guard case .edit(let present) = purpose else { return false }
        return !field.isRequired && present.contains(field.name)
    }

    /// The control and the button keep their places while the field is marked, so no row moves.
    private func removableRow(_ field: VaultField) -> some View {
        let isRemoved = draft.removed.contains(field.name)
        let inset = field.isMultiline ? SecretValueEditor.firstLineInset : 0
        return HStack(alignment: field.isMultiline ? .top : .center, spacing: 8) {
            control(field)
                .opacity(isRemoved ? 0 : 1)
                .disabled(isRemoved)
                .accessibilityHidden(isRemoved)
                .overlay(alignment: field.isMultiline ? .top : .center) {
                    if isRemoved {
                        HStack {
                            Text(field.label)
                            Spacer()
                            Text("Removed when you save")
                                .foregroundStyle(.secondary)
                        }
                        .padding(.top, inset)
                        .accessibilityElement(children: .combine)
                    }
                }
            Button {
                draft.toggleRemoval(of: field)
            } label: {
                ZStack {
                    Text("Remove").opacity(isRemoved ? 0 : 1)
                    Text("Keep").opacity(isRemoved ? 1 : 0)
                }
            }
            .controlSize(.small)
            .fixedSize()
            .padding(.top, inset)
            .accessibilityLabel(Text(verbatim: "\(isRemoved ? "Keep" : "Remove") \(field.bareNoun)"))
        }
    }

    // MARK: One field

    @ViewBuilder
    private func control(_ field: VaultField) -> some View {
        if let editor = draft.editor(of: field) {
            editorRow(field, editor)
        } else if field.isSecret {
            let isGenerated = field.name == draft.kind.generatedField
            CredentialSecretField(
                title: field.label, subject: field.bareNoun, prompt: prompt(of: field), text: draft.line(of: field),
                reveal: draft.isRevealed(field), options: isGenerated ? Bindable(draft).options : nil, focus: focus,
                field: .line(field.name), onGenerate: onGenerate
            )
        } else {
            TextField(field.label, text: draft.line(of: field), prompt: prompt(of: field).map { Text(verbatim: $0) })
                .focused(focus, equals: .line(field.name))
                .autocorrectionDisabled()
        }
    }

    private func editorRow(_ field: VaultField, _ editor: SecretDraft) -> some View {
        let isRevealed = draft.isRevealed(field)
        return HStack(alignment: .top, spacing: 8) {
            // The editor says it to VoiceOver itself.
            Text(field.label)
                .fixedSize()
                .padding(.top, SecretValueEditor.firstLineInset)
                .padding(.trailing, 8)
                .accessibilityHidden(true)
            SecretValueEditor(
                draft: editor,
                hidesText: field.isSecret && !isRevealed.wrappedValue,
                label: field.label,
                prompt: prompt(of: field),
                takesFocus: field.name == openingEditor
            )
            if field.isSecret {
                RevealButton(subject: field.bareNoun, isRevealed: isRevealed.wrappedValue) {
                    isRevealed.wrappedValue.toggle()
                }
                .padding(.top, SecretValueEditor.firstLineInset)
            }
        }
    }

    /// What stands in the empty field.
    private func prompt(of field: VaultField) -> String? {
        if purpose != .create { return "Unchanged" }
        switch (draft.kind, field.name) {
        case (.login, "username"): return "you@example.com"
        case (.login, "url"): return "https://example.com (optional)"
        case (.api, "url"): return "https://api.example.com (optional)"
        case (.database, "url"): return "postgres://…"
        case (.database, "port"): return "5432"
        default: return field.isRequired ? nil : "Optional"
        }
    }
}
