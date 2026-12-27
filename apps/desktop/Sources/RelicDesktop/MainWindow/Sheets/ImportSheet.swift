import RelicDesktopCore
import SwiftUI

/// What importing a file would do, and the choice for the secrets that exist. The names are pieces of the
/// file, and a broken file can make a part of a value look like one. So they are in this sheet only: what
/// is said after it closes has numbers.
struct ImportSheet: View {
    static let size = CGSize(width: 480, height: 396)
    /// How many rows of each kind are shown. The form builds all of them at once, and nobody reads more here.
    private static let maxRows = 300

    let environment: AppEnvironment
    /// Goes to the CLI. The app never opens the file.
    let path: String
    let project: Project
    let listed: ProjectEnvironment
    let folder: ProjectFolder?

    /// Nil while it loads and after it failed.
    @State private var plan: ImportPlan? = nil
    @State private var planFailure: VaultError? = nil
    @State private var existing = ExistingSecrets.keep
    @State private var failure: VaultError? = nil
    /// True after an import that found something else than the plan, until the next one.
    @State private var hasChanged = false
    @State private var isImporting = false
    /// True while a plan loads, also when an old one is still on screen.
    @State private var isPlanning = false

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Import \(fileName)"),
            place: place,
            accessory: plan?.conflicts.isEmpty == false ? AnyView(existingPicker) : nil,
            slot: slot,
            leading: SheetAction.openDashboard(for: failure),
            action: SheetAction(
                title: "Import",
                isEnabled: canImport,
                isBusy: isImporting,
                busyLabel: "Importing",
                perform: runImport
            ),
            isRunning: isImporting,
            onCancel: { environment.router.closeSheet() }
        ) {
            rows
        }
        .interactiveDismissDisabled(isImporting)
        .onChange(of: existing) {
            failure = nil
            hasChanged = false
        }
        .task { await loadPlan() }
    }

    private var fileName: String {
        ListedName((path as NSString).lastPathComponent).display
    }

    private var place: String {
        let names = [listed.name, folder?.name].compactMap { $0?.display }
        return "\(project.name.display) · \(names.joined(separator: "/"))"
    }

    private var existingPicker: some View {
        Picker("Secrets that exist", selection: $existing) {
            Text("Keep Existing").tag(ExistingSecrets.keep)
            Text("Replace Existing").tag(ExistingSecrets.replace)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .fixedSize()
        .frame(maxWidth: .infinity)
    }

    // MARK: Rows

    @ViewBuilder
    private var rows: some View {
        if let plan {
            planRows(plan)
        } else if planFailure == .unsupportedCLI {
            OutdatedCLIRow()
        } else if let planFailure {
            FailureBox(title: "The file wasn’t read", message: planFailure.brief, fillsRow: true) {
                Task { await loadPlan() }
            }
        } else {
            PlanSkeletonRow(width: 148, label: "Reading the file")
            PlanSkeletonRow(width: 114)
            PlanSkeletonRow(width: 162)
        }
    }

    @ViewBuilder
    private func planRows(_ plan: ImportPlan) -> some View {
        // By position: a line can be there twice.
        ForEach(plan.created.indices.prefix(Self.maxRows), id: \.self) { index in
            PlannedNameRow(name: plan.created[index], outcome: nil)
        }
        moreRow(after: plan.created.count)
        ForEach(plan.conflicts.indices.prefix(Self.maxRows), id: \.self) { index in
            PlannedNameRow(name: plan.conflicts[index], outcome: existing == .replace ? "replaced" : "kept")
        }
        moreRow(after: plan.conflicts.count)
        ForEach(plan.invalid.indices.prefix(Self.maxRows), id: \.self) { index in
            InvalidEntryRow(entry: plan.invalid[index])
        }
        moreRow(after: plan.invalid.count)
        if plan.unchanged > 0 {
            Text(verbatim: "\(plan.unchanged.formatted()) \(plan.unchanged == 1 ? "is" : "are") the same here")
                .foregroundStyle(.secondary)
        } else if plan.created.isEmpty, plan.conflicts.isEmpty, plan.invalid.isEmpty {
            Text("No secrets in this file")
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func moreRow(after count: Int) -> some View {
        if count > Self.maxRows {
            Text(verbatim: "and \((count - Self.maxRows).formatted()) more")
                .foregroundStyle(.secondary)
        }
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if let failure { return .error(failure.brief) }
        if hasChanged { return .warning("The file or the environment changed. Check the plan again.") }
        if let plan {
            if let warning = Self.warning(about: plan.invalid) { return .warning(warning) }
            if existing == .replace, !plan.conflicts.isEmpty {
                return .warning(plan.conflicts.count == 1
                    ? "1 value is replaced. The old one stays in the secret’s history."
                    : "\(plan.conflicts.count.formatted()) values are replaced. The old ones stay in each secret’s history.")
            }
        }
        // There is nothing to explain then.
        if planFailure == .unsupportedCLI { return nil }
        return .note("Relic encrypts the values on this Mac before it sends them.")
    }

    private static func warning(about invalid: [ImportPlan.Invalid]) -> String? {
        guard !invalid.isEmpty else { return nil }
        let isOne = invalid.count == 1
        // Only a .env file has lines. A name that isn't valid or is there twice has no use for the advice.
        guard invalid.contains(where: { $0.key.hasPrefix("line ") }) else {
            return "\(isOne ? "1 entry is" : "\(invalid.count.formatted()) entries are") left out."
        }
        return "\(isOne ? "1 line can’t be read and is" : "\(invalid.count.formatted()) lines can’t be read and are") left out. "
            + "A value over several lines needs quotes."
    }

    // MARK: Actions

    private var canImport: Bool {
        guard let plan, !isPlanning else { return false }
        return plan.writes(existing) > 0 && !environment.projects.isChanging
    }

    /// A plan on screen stays there until the new one is loaded, so the list doesn't flash.
    private func loadPlan() async {
        isPlanning = true
        defer { isPlanning = false }
        planFailure = nil
        let store = environment.projects, path = path, id = listed.id, folderID = folder?.id
        switch await environment.actions.look({ try await store.importPlan(of: path, into: id, folder: folderID) }) {
        case .success(let loaded)?: plan = loaded
        case .failure(let error)?:
            plan = nil
            planFailure = error
        // The app locked, and the sheet is closed.
        case nil: break
        }
    }

    private func runImport() {
        guard let plan, canImport, !isImporting else { return }
        let store = environment.projects, path = path, id = listed.id, folderID = folder?.id, existing = existing
        failure = nil
        hasChanged = false
        isImporting = true
        Task {
            let submission = await environment.actions.submit {
                try await store.importSecrets(from: path, into: id, folder: folderID, plan: plan, existing: existing)
            }
            switch submission {
            case .done(let result):
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast(
                    result.written == 0 ? "Nothing to import" : "Imported \(Plural.count(result.written, "secret"))")
            case .failed(.reviewChanged):
                isImporting = false
                hasChanged = true
                await loadPlan()
            case .failed(let error):
                isImporting = false
                failure = error
                // A part can be in, and the store refuses the old plan then.
                await loadPlan()
            case .dropped:
                isImporting = false
            }
        }
    }
}

/// A name that the import writes or keeps. A new one needs no word.
private struct PlannedNameRow: View {
    let name: String
    let outcome: String?

    var body: some View {
        HStack(spacing: 8) {
            Text(verbatim: name)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let outcome {
                Text(verbatim: outcome)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .fixedSize()
            }
        }
        .lineLimit(1)
        .help(name)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: outcome.map { "\(name), \($0)" } ?? name))
    }
}

private struct InvalidEntryRow: View {
    let entry: ImportPlan.Invalid

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: entry.key)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .truncationMode(.middle)
            Text(verbatim: entry.reason)
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .help("\(entry.key)\n\(entry.reason)")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(entry.key), left out, \(entry.reason)"))
    }
}

/// A bar in the place of a name while the plan loads.
private struct PlanSkeletonRow: View {
    let width: CGFloat
    /// What VoiceOver says. The first row says it for all of them.
    var label: String?

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: 9)
            .frame(maxWidth: .infinity, minHeight: 16, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label ?? "")
            .accessibilityHidden(label == nil)
    }
}
