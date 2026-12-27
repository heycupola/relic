import AppKit
import RelicDesktopCore
import SwiftUI

/// How the root of an environment, or a folder, differs from an earlier time, and the choice of what comes back.
/// Only names and version numbers are compared, so nothing here asks for Touch ID. What a restore replaces
/// stays in each secret's history, so this sheet is the only question.
struct TimelineSheet: View {
    static let size = CGSize(width: 480, height: 460)
    /// How many rows of a section are shown, as in `ImportSheet`.
    private static let maxRows = 300
    /// How long the time has to stay the same before it is compared: each part of it is typed on its own.
    private static let pause = Duration.milliseconds(700)

    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    let folder: ProjectFolder?

    @State private var time: Date
    /// Of `minute`. Nil while it loads for the first time and after it failed.
    @State private var comparison: TimelineComparison? = nil
    @State private var loadFailure: VaultError? = nil
    @State private var isLoading = true
    /// Counts what makes an answer that is still on its way too old: a new time and a newer load.
    @State private var turn = 0
    @State private var ticked: Set<TimelineRow.ID> = []
    @State private var failure: VaultError? = nil
    /// True after a restore that found another state, until the next choice.
    @State private var hasChanged = false
    @State private var isRestoring = false

    init(environment: AppEnvironment, project: Project, listed: ProjectEnvironment, folder: ProjectFolder?) {
        self.environment = environment
        self.project = project
        self.listed = listed
        self.folder = folder
        _time = State(initialValue: Self.minute(of: Date().addingTimeInterval(-24 * 60 * 60)))
    }

    private var store: ProjectStore { environment.projects }
    private var canChange: Bool { project.permissions.canChange }
    /// Until the answer is here, what the project says.
    private var canRestore: Bool { canChange && comparison?.canRestore != false }

    /// The picker shows no seconds, and its largest date is this moment with them.
    private var minute: Date { Self.minute(of: time) }

    private static func minute(of date: Date) -> Date {
        Date(timeIntervalSince1970: (date.timeIntervalSince1970 / 60).rounded(.down) * 60)
    }

    var body: some View {
        SheetScaffold(
            title: SheetTitle.plain("Timeline"),
            place: place,
            accessory: AnyView(timePicker),
            slot: slot,
            leading: SheetAction.openDashboard(for: failure ?? loadFailure) ?? (canChange ? selectAll : nil),
            action: canChange ? restoreAction : SheetAction(title: "Done") { environment.router.closeSheet() },
            isRunning: isRestoring,
            hasOwnSections: true,
            hasCancel: canChange,
            onCancel: { environment.router.closeSheet() }
        ) {
            rows
        }
        .interactiveDismissDisabled(isRestoring)
        .background(KeyEventMonitor(handler: handleKey))
        .onChange(of: minute) { compareSoon() }
        .task { await load() }
        // A comparison that still waits for its turn isn't needed any more.
        .onDisappear { turn += 1 }
    }

    /// "Done" has the Return key. Without "Cancel" the cancel key closes the sheet too.
    private func handleKey(_ event: NSEvent) -> Bool {
        guard !canChange, event.keyCode == Key.escape, Key.modifiers(event).isEmpty else { return false }
        environment.router.closeSheet()
        return true
    }

    private var place: String {
        let names = [listed.name, folder?.name].compactMap { $0?.display }
        return "\(project.name.display) · \(names.joined(separator: "/"))"
    }

    private var timePicker: some View {
        // The CLI takes no time before 1970, and the start of it isn't after it.
        DatePicker("Compare with", selection: $time, in: Date(timeIntervalSince1970: 60)...Date(),
                   displayedComponents: [.date, .hourAndMinute])
            .datePickerStyle(.stepperField)
            .help("Local time · \(TimeZone.current.identifier)")
            .fixedSize()
            .frame(maxWidth: .infinity, alignment: .leading)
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
                FailureBox(title: "The timeline didn’t load", message: loadFailure.brief, fillsRow: true) {
                    Task { await load() }
                }
            }
        } else {
            Section {
                SkeletonRow(upper: 132, lower: 204, label: "Loading the timeline")
                SkeletonRow(upper: 98, lower: 204)
                SkeletonRow(upper: 156, lower: 148)
            }
        }
    }

    @ViewBuilder
    private func sections(of comparison: TimelineComparison) -> some View {
        section("Changed", .changed, of: comparison)
        section("Deleted", .removed, of: comparison)
        section("Renamed", .renamed, of: comparison, footer: "A restore keeps today’s names.")
        section("Unknown", .unavailable, of: comparison, footer: "To restore one of these, choose a version in its History.")
        section("Added", .added, of: comparison, footer: "A restore never deletes a secret.")
        if comparison.omitted > 0 {
            Section {
                Text("This app couldn’t read \(Plural.count(comparison.omitted, "row")). The Relic CLI lists \(comparison.omitted == 1 ? "it" : "them").")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        }
        if comparison.rows.isEmpty, comparison.omitted == 0 {
            Section {
                Text(comparison.unchanged == 0 ? "No secrets here" : "Nothing changed since then")
                    .foregroundStyle(.secondary)
            }
        } else if comparison.unchanged > 0 {
            Section {
                Text(comparison.unchanged == 1 ? "1 other is the same." : "\(comparison.unchanged.formatted()) others are the same.")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func section(_ title: String, _ status: TimelineRow.Status, of comparison: TimelineComparison,
                         footer: String? = nil) -> some View {
        let rows = comparison.rows.filter { $0.status == status }
        if !rows.isEmpty {
            Section {
                ForEach(rows.prefix(Self.maxRows)) { row in
                    TimelineRowView(row: row, retentionLimit: comparison.retentionLimit, tick: tick(for: row))
                }
                if rows.count > Self.maxRows {
                    Text(verbatim: "and \((rows.count - Self.maxRows).formatted()) more")
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text(title)
            } footer: {
                if let footer {
                    Text(footer)
                }
            }
        }
    }

    // MARK: Choosing

    /// The rows on screen that can come back, from the top. Nothing that isn't on screen is ever ticked.
    private var restorable: [TimelineRow] {
        guard let comparison, canRestore else { return [] }
        return [.changed, .removed].flatMap { status in
            comparison.rows.filter { $0.status == status }.prefix(Self.maxRows).filter(\.isRestorable)
        }
    }

    private var isFull: Bool { ticked.count >= TimelineComparison.maxRestored }

    private func tick(for row: TimelineRow) -> TimelineRowView.Tick {
        guard canRestore, row.status == .changed || row.status == .removed else { return .none }
        guard row.isRestorable else { return .space }
        return .box(
            Binding(get: { ticked.contains(row.id) }, set: { isOn in
                var ticks = ticked
                if isOn { ticks.insert(row.id) } else { ticks.remove(row.id) }
                choose(ticks)
            }),
            // A list that loads again can be another one in a moment.
            isEnabled: !isLoading && (ticked.contains(row.id) || !isFull))
    }

    private func choose(_ ticks: Set<TimelineRow.ID>) {
        ticked = ticks
        failure = nil
        hasChanged = false
    }

    /// Stops at the most that one restore takes. The rest can't be ticked then, so all that can be are.
    private var selectAll: SheetAction {
        let all = Set(restorable.prefix(TimelineComparison.maxRestored).map(\.id))
        let hasAll = !all.isEmpty && ticked.count == all.count
        return SheetAction(
            title: hasAll ? "Deselect All" : "Select All", isEnabled: !all.isEmpty && !isLoading && !isRestoring
        ) {
            choose(hasAll ? [] : all)
        }
    }

    // MARK: Slot

    private var slot: SheetSlot? {
        if let failure { return .error(failure.brief) }
        if hasChanged { return .warning("This changed while you looked at it. Nothing was restored.") }
        if isFull { return .note("A restore takes at most \(TimelineComparison.maxRestored) secrets at a time.") }
        // There is nothing to explain then.
        if loadFailure == .unsupportedCLI { return nil }
        let note = canRestore
            ? "Restore brings the ticked secrets back as they were then. What it replaces stays in each secret’s history."
            : "Only names and versions are compared. No value is read."
        let hasFolders = folder == nil && !listed.folders.isEmpty
        return .note(hasFolders ? "\(note) Each folder has its own timeline." : note)
    }

    // MARK: Actions

    /// Rows for another time must not stay on screen.
    private func compareSoon() {
        comparison = nil
        loadFailure = nil
        isLoading = true
        choose([])
        turn += 1
        let turn = turn
        Task {
            try? await Task.sleep(for: Self.pause)
            guard turn == self.turn else { return }
            await load()
        }
    }

    /// A comparison on screen stays there until the new one is loaded, so the list doesn't flash.
    private func load() async {
        turn += 1
        let turn = turn, store = store, id = listed.id, folderID = folder?.id, time = minute
        isLoading = true
        loadFailure = nil
        let result = await environment.actions.look { try await store.timeline(of: id, folder: folderID, at: time) }
        guard turn == self.turn else { return }
        isLoading = false
        switch result {
        case .success(let loaded)?:
            // The ticks are positions in the comparison that they were made in.
            if loaded != comparison { ticked = [] }
            comparison = loaded
        case .failure(let error)?:
            comparison = nil
            ticked = []
            loadFailure = error
        // The app locked, and the sheet is closed.
        case nil: break
        }
    }

    private var canRun: Bool {
        comparison != nil && canRestore && !ticked.isEmpty && !isLoading && !store.isChanging
    }

    private var restoreAction: SheetAction {
        SheetAction(title: "Restore", isEnabled: canRun, isBusy: isRestoring, busyLabel: "Restoring", perform: restore)
    }

    private func restore() {
        guard let comparison, canRun, !isRestoring else { return }
        let store = store, id = listed.id, folderID = folder?.id, ticked = ticked
        failure = nil
        hasChanged = false
        isRestoring = true
        Task {
            let submission = await environment.actions.submit {
                try await store.restoreTimeline(ticked, from: comparison, of: id, folder: folderID)
            }
            switch submission {
            case .done(let count):
                // The dots stay while the sheet closes.
                environment.router.closeSheet()
                environment.feedback.showToast("Restored \(Plural.count(count, "secret"))")
            case .failed(.reviewChanged):
                isRestoring = false
                hasChanged = true
                self.ticked = []
                await load()
            case .failed(let error):
                isRestoring = false
                failure = error
                await load()
            case .dropped:
                isRestoring = false
            }
        }
    }
}

/// A secret of the comparison: its key, and under it what happened since then, or why it can't come back.
private struct TimelineRowView: View {
    enum Tick {
        case none
        /// The place of a checkbox, so the keys of a section stay in one line.
        case space
        case box(Binding<Bool>, isEnabled: Bool)
    }

    let row: TimelineRow
    let retentionLimit: Int
    let tick: Tick

    var body: some View {
        HStack(spacing: 8) {
            checkbox
            if case .box(let isOn, isEnabled: true) = tick {
                // A click on the name ticks the row, as a click on a checkbox's own title does.
                texts
                    .contentShape(Rectangle())
                    .onTapGesture { isOn.wrappedValue.toggle() }
            } else {
                texts
            }
        }
    }

    private var texts: some View {
        let detail = TimelineText.detail(of: row, retentionLimit: retentionLimit)
        return VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: row.key.display)
                .font(RelicTheme.monoDataFont)
                .foregroundStyle(Color.primary)
                .truncationMode(.middle)
            if let detail {
                Text(verbatim: detail)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
            }
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: detail == nil ? nil : 34, alignment: .leading)
        .help([row.key.display, detail].compactMap { $0 }.joined(separator: "\n"))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spoken(detail)))
    }

    @ViewBuilder
    private var checkbox: some View {
        switch tick {
        case .none:
            EmptyView()
        case .space:
            box(.constant(false))
                .hidden()
                .disabled(true)
                .accessibilityHidden(true)
        case .box(let isOn, let isEnabled):
            box(isOn)
                .disabled(!isEnabled)
        }
    }

    private func box(_ isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            Text(verbatim: row.key.display)
        }
        .toggleStyle(.checkbox)
        .labelsHidden()
    }

    /// "API_URL, value changed since version 2".
    private func spoken(_ detail: String?) -> String {
        guard let detail else { return row.key.display }
        // "Was OLD_NAME" keeps the name as it is.
        return "\(row.key.display), \(detail.prefix(1).lowercased())\(detail.dropFirst())"
    }
}

/// The line under a key.
private enum TimelineText {
    /// Nil for a secret that was added: its section says all.
    static func detail(of row: TimelineRow, retentionLimit: Int) -> String? {
        switch row.status {
        case .changed:
            guard row.isRestorable, let version = row.version else { return blocked(row.blocked) }
            return "\(changes(row.changes)) changed since version \(version)"
        case .removed:
            guard row.isRestorable, let version = row.version else { return blocked(row.blocked) }
            return "Deleted since version \(version)"
        case .renamed:
            return row.nameThen.map { "Was \($0.display)" }
        case .unavailable:
            return unavailable(row.unavailable, retentionLimit: retentionLimit)
        case .added:
            return nil
        }
    }

    /// "Value", "Value and type", "Value, scope and type".
    private static func changes(_ changes: [TimelineRow.Change]) -> String {
        let words = changes.map { change in
            switch change {
            case .value: "value"
            case .scope: "scope"
            case .type: "type"
            }
        }
        let head = words.dropLast().joined(separator: ", ")
        let text = [head, words.last ?? ""].filter { !$0.isEmpty }.joined(separator: " and ")
        return "\(text.prefix(1).uppercased())\(text.dropFirst())"
    }

    private static func blocked(_ reason: TimelineRow.Block?) -> String {
        switch reason {
        case .nameInUse: "Another secret has this name now"
        case .retiredKey: "Its version from then uses an earlier project key"
        case .scopeChange: "Its scope was different then, and a restore keeps the scope"
        case .wouldDelete, .renamed, .unavailable, .other, nil: "Can’t be restored here"
        }
    }

    private static func unavailable(_ reason: TimelineRow.Gap?, retentionLimit: Int) -> String {
        switch reason {
        case .pruned: "Older versions are gone: the plan keeps \(retentionLimit.formatted())"
        case .purged: "A key rotation cleared its history"
        case .versionGap: "A version from that time is missing"
        case .restoredUnrecorded: "It was deleted and restored without a record"
        case .unrecordedChange: "It changed without a record"
        case .inconsistent: "Its history is out of order"
        case .tooMuchHistory: "It has more history than fits in one request"
        case .other, nil: "Its history can’t tell"
        }
    }
}
