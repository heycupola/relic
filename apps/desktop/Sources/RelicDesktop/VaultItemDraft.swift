import AppKit
import Observation
import RelicDesktopCore
import SwiftUI

/// What is typed into the fields of one kind of vault item, for New Credential and for Edit. It
/// lives as long as its form, and the form wipes it on save, cancel, lock and when it is left. The
/// form makes another one for another kind.
@MainActor
@Observable
final class VaultItemDraft {
    let kind: CredentialKind
    /// The texts of one line, by field name.
    private var lines: [String: String]
    /// The texts of several lines, by field name.
    @ObservationIgnored private let editors: [String: SecretDraft]
    /// The secret fields whose eye is on.
    private var revealed: Set<String> = []
    /// The optional fields that a save takes away from the item. Only Edit has these.
    private(set) var removed: Set<String> = []
    var options: SecretGenerator.Options
    /// The clipboard's change count at the last paste into each secret field of one line. An editor
    /// has its own.
    @ObservationIgnored private var pasteChangeCounts: [String: Int] = [:]
    /// How often the form emptied the draft. A file that was still being read then is not put into it.
    @ObservationIgnored private(set) var wipeCount = 0

    init(kind: CredentialKind) {
        self.kind = kind
        options = .recommended(for: kind)
        var lines: [String: String] = [:], editors: [String: SecretDraft] = [:]
        for field in kind.fields {
            if field.isMultiline { editors[field.name] = SecretDraft() } else { lines[field.name] = "" }
        }
        self.lines = lines
        self.editors = editors
    }

    // MARK: For the rows

    func editor(of field: VaultField) -> SecretDraft? { editors[field.name] }

    func line(of field: VaultField) -> Binding<String> {
        Binding(get: { self.lines[field.name] ?? "" }, set: { self.lines[field.name] = $0 })
    }

    func isRevealed(_ field: VaultField) -> Binding<Bool> {
        Binding(
            get: { self.revealed.contains(field.name) },
            set: { isOn in
                if isOn { self.revealed.insert(field.name) } else { self.revealed.remove(field.name) }
            }
        )
    }

    /// Marks an optional field as removed, or keeps it. What was typed into it is gone either way.
    func toggleRemoval(of field: VaultField) {
        clear(field)
        if removed.remove(field.name) == nil { removed.insert(field.name) }
    }

    // MARK: For the form

    /// Changes with every edit, except when an editor's text becomes another one of the same length.
    struct Extent: Equatable {
        let lines: [String: String]
        let lengths: [String: Int]
        let removed: Set<String>
    }

    var extent: Extent {
        Extent(lines: lines, lengths: editors.mapValues(\.length), removed: removed)
    }

    /// The names of the fields with a text. Spaces are none where Core trims them.
    private var given: Set<String> {
        Set(kind.fields.filter { field in
            if let editor = editors[field.name] { return !editor.isEmpty }
            let line = lines[field.name] ?? ""
            return field.isSecret ? !line.isEmpty : !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }.map(\.name))
    }

    /// Whether a new item has all that its kind needs.
    var isComplete: Bool { kind.isComplete(with: given) }

    /// Whether an edit has anything to save.
    var hasChange: Bool { !given.isEmpty || !removed.isEmpty }

    /// The fields with a text. Make them late, for the call that saves them.
    func values() -> [String: SecretValue] {
        var values: [String: SecretValue] = [:]
        for name in given { values[name] = editors[name]?.value() ?? SecretValue(lines[name] ?? "") }
        return values
    }

    /// True while Return adds a line and doesn't save.
    var isInEditor: Bool { editors.values.contains(where: \.hasKeyboard) }

    /// Fills the kind's generated field, for a kind that has one.
    func generate() throws(SecretGenerator.GeneratorError) {
        guard let name = kind.generatedField else { return }
        lines[name] = try SecretGenerator().generate(options)
        removed.remove(name)
        // What is saved is no longer what was pasted.
        pasteChangeCounts[name] = nil
        Announcer.announce("Generated a \(options.length) character value")
    }

    /// Puts a file in the place of what a file item's fields hold. The content is hidden, as after a paste.
    func fill(from file: VaultFileText) {
        lines["filename"] = file.name ?? ""
        revealed.remove("content")
        editors["content"]?.replace(with: file.text)
        Announcer.announce("Filled in from the file")
    }

    // MARK: The clipboard

    /// For "Clear the clipboard after saving a pasted value". The count says after the save whether
    /// the clipboard still holds what was pasted, so nothing is read from it.
    func notePaste(into name: String) {
        guard let field = kind.field(name), field.isSecret, !field.isMultiline else { return }
        pasteChangeCounts[name] = Pasteboard.changeCount
    }

    func clearPastedClipboard() {
        for count in pasteChangeCounts.values { Pasteboard.clear(ifUnchangedSince: count) }
        for field in kind.fields where field.isSecret { editors[field.name]?.clearPastedClipboard() }
    }

    // MARK: Wiping

    /// Empties every field. What is marked as removed stays marked, so the rows don't change while a
    /// sheet closes.
    func wipe() {
        for field in kind.fields { clear(field) }
        wipeCount += 1
    }

    private func clear(_ field: VaultField) {
        if let editor = editors[field.name] { editor.wipe() } else { lines[field.name] = "" }
        revealed.remove(field.name)
        pasteChangeCounts[field.name] = nil
    }
}
