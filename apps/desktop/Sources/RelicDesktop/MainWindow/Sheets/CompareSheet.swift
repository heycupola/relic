import AppKit
import RelicDesktopCore
import SwiftUI

/// The secret names that only one of two environments of a project has. No value is read, so nothing here asks
/// for Touch ID, and nothing here changes anything.
struct CompareSheet: View {
    static let size = CGSize(width: 480, height: 460)
    /// How many rows of a section are shown, as in `ImportSheet`.
    private static let maxRows = 300

    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    /// What can be chosen, as it was when the sheet opened. `SheetHost` opens no sheet without any.
    private let others: [ProjectEnvironment]

    @State private var otherID: ProjectEnvironment.ID
    /// With `otherID`. Nil while it loads and after it failed.
    @State private var comparison: EnvironmentComparison? = nil
    @State private var loadFailure: VaultError? = nil
    /// Counts the loads. The answer of an earlier one is dropped.
    @State private var turn = 0

    init(environment: AppEnvironment, project: Project, listed: ProjectEnvironment) {
        self.environment = environment
        self.project = project
        self.listed = listed
        others = project.listedEnvironments.filter { $0.id != listed.id }
        _otherID = State(initialValue: others.first?.id ?? listed.id)
    }

    private var other: ProjectEnvironment { others.first { $0.id == otherID } ?? listed }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Compare"),
            place: "\(project.name.display) · \(listed.name.display)",
            accessory: AnyView(otherPicker),
            slot: slot,
            leading: SheetAction.openDashboard(for: loadFailure),
            action: SheetAction(title: "Done") { environment.router.closeSheet() },
            isRunning: false,
            hasOwnSections: true,
            hasCancel: false,
            onCancel: { environment.router.closeSheet() }
        ) {
            rows
        }
        .background(KeyEventMonitor(handler: handleKey))
        .task { await load() }
    }

    /// "Done" has the Return key. Without "Cancel" the cancel key closes the sheet too.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard event.keyCode == Key.escape, Key.modifiers(event).isEmpty else { return false }
        environment.router.closeSheet()
        return true
    }

    /// As wide as its names need. When that is wider than the sheet, it takes the sheet's width and cuts the name.
    private var otherPicker: some View {
        ViewThatFits(in: .horizontal) {
            picker.fixedSize()
            picker
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var picker: some View {
        Picker("Compare with", selection: Binding(get: { otherID }, set: { choose($0) })) {
            ForEach(others) { choice in
                Text(verbatim: choice.name.display).tag(choice.id)
            }
        }
        .help(other.name.display)
    }

    /// The rows go in the same step as the choice: those of another environment must never stand under the new
    /// one's name.
    private func choose(_ id: ProjectEnvironment.ID) {
        guard id != otherID else { return }
        otherID = id
        reload()
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        if let comparison {
            sections(of: comparison)
        } else if loadFailure == .unsupportedCLI {
            Section { OutdatedCLIRow() }
        } else if let loadFailure {
            Section {
                FailureBox(title: "The comparison didn’t load", message: loadFailure.brief, fillsRow: true) {
                    reload()
                }
            }
        } else {
            Section {
                NameSkeletonRow(width: 148, label: "Loading the comparison")
                NameSkeletonRow(width: 114)
                NameSkeletonRow(width: 162)
            }
        }
    }

    @ViewBuilder
    private func sections(of comparison: EnvironmentComparison) -> some View {
        section(comparison.onlyInBase, onlyIn: listed)
        section(comparison.onlyInOther, onlyIn: other)
        if comparison.omitted > 0 {
            Section {
                Text("This app couldn’t read \(Plural.count(comparison.omitted, "row")). The Relic CLI lists \(comparison.omitted == 1 ? "it" : "them").")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        }
        if comparison.onlyInBase.isEmpty, comparison.onlyInOther.isEmpty, comparison.omitted == 0 {
            Section {
                Text(comparison.inBoth == 0 ? "No secrets in either environment" : "Both have the same names")
                    .foregroundStyle(.secondary)
            }
        } else if comparison.inBoth > 0 {
            Section {
                Text(comparison.inBoth == 1 ? "1 other is in both." : "\(comparison.inBoth.formatted()) others are in both.")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func section(_ rows: [EnvironmentComparison.Row], onlyIn place: ProjectEnvironment) -> some View {
        if !rows.isEmpty {
            let title = "Only in \(place.name.display)"
            Section {
                ForEach(rows.prefix(Self.maxRows)) { row in
                    NameRow(name: row.key.display, word: row.folder?.display)
                }
                if rows.count > Self.maxRows {
                    Text(verbatim: "and \((rows.count - Self.maxRows).formatted()) more")
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text(verbatim: title)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .help(title)
            }
        }
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        // There is nothing to explain then.
        if loadFailure == .unsupportedCLI { return nil }
        let note = "Only names are compared. No value is read."
        let hasFolders = !listed.folders.isEmpty || !other.folders.isEmpty
        return .note(hasFolders ? "\(note) A secret in a folder is compared with the folder of the same name." : note)
    }

    // MARK: Loading

    /// The skeleton stands in the rows' place until the answer is here.
    private func reload() {
        comparison = nil
        loadFailure = nil
        Task { await load() }
    }

    private func load() async {
        turn += 1
        let turn = turn, store = environment.projects, id = listed.id, otherID = otherID
        let result = await environment.actions.look { try await store.compareSecrets(of: id, with: otherID) }
        guard turn == self.turn else { return }
        switch result {
        case .success(let loaded)?:
            loadFailure = nil
            comparison = loaded
        case .failure(let error)?:
            comparison = nil
            loadFailure = error
        // The app locked, and the sheet is closed.
        case nil: break
        }
    }
}
