import AppKit
import RelicDesktopCore
import SwiftUI

/// The versions of a secret, newest first, while its history is open. Never a value: one
/// version's value shows in a popover on its row after "Show Value" and the system's prompt.
struct SecretHistoryRows: View {
    let environment: AppEnvironment
    let context: SecretContext

    var body: some View {
        if environment.secrets.isHistoryOpen {
            switch state {
            case .failed:
                // The header holds the box that says so.
                EmptyView()
            case .loading:
                Section {
                    ForEach(0 ..< 3, id: \.self) { index in
                        SecretVersionSkeletonRow(index: index)
                            // One element stands for all three.
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(index == 0 ? "Loading history" : "")
                            .accessibilityHidden(index > 0)
                    }
                }
            case .loaded(let history):
                Section {
                    ForEach(history.versions) { version in
                        row(version)
                    }
                } footer: {
                    notes(history)
                }
            }
        }
    }

    /// The history as loaded for this secret. Until the store has it, it is on its way.
    private var state: ProjectStore.History.State {
        guard let history = environment.projects.history, history.ref == context.ref else { return .loading }
        return history.state
    }

    @ViewBuilder
    private func row(_ version: SecretVersion) -> some View {
        if let number = version.version {
            let secrets = environment.secrets
            let isSelected = secrets.selectedVersion == number
            // Read here, so that the row is drawn again when the store's state changes.
            let isValueShown = shownVersion == number
            Button {
                secrets.toggleVersion(number)
            } label: {
                SecretVersionRow(version: version)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // While a restore runs the list is about to change, and a click would select a row of the old one.
            .allowsHitTesting(environment.actions.busy != .restoringVersion(context.ref))
            .accessibilityAddTraits(isSelected ? .isSelected : [])
            .popover(
                isPresented: Binding(
                    get: { isValueShown },
                    // A click outside closes the popover, and the value goes with it.
                    set: { isPresented in
                        if !isPresented, isValueShown { environment.projects.values.hide() }
                    }
                ),
                attachmentAnchor: .rect(.bounds),
                arrowEdge: .bottom
            ) {
                VersionValuePopover(environment: environment, context: context, version: number)
            }
            .onChange(of: isValueShown) { _, isShown in
                if !isShown { Announcer.announce("Value hidden") }
            }
            .listRowBackground(isSelected ? Color(nsColor: .unemphasizedSelectedContentBackgroundColor) : nil)
        } else {
            // The CLI can't restore or reveal a row without a number.
            SecretVersionRow(version: version)
        }
    }

    /// The version whose value the store holds right now, when it is one of this secret's.
    private var shownVersion: Int? {
        if case .shown(.version(let number, context.ref, _), _) = environment.projects.values.state { number } else { nil }
    }

    @ViewBuilder
    private func notes(_ history: SecretHistory) -> some View {
        let earlier = history.versions.filter { !$0.isCurrent }.count
        let candidates: [String?] = [
            earlier >= history.retentionLimit
                ? "Relic keeps the last \(Plural.count(history.retentionLimit, "earlier version")) of a secret."
                : nil,
            history.omitted > 0 ? "\(Plural.count(history.omitted, "version")) can’t be shown." : nil,
        ]
        let lines = candidates.compactMap { $0 }
        if !lines.isEmpty {
            Text(lines.joined(separator: "\n"))
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .textCase(nil)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// One version: its number and who changed it, then what happened to it and when.
private struct SecretVersionRow: View {
    let version: SecretVersion

    var body: some View {
        let date = VaultFormat.modified(version.changedAt)
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    Text(title)
                        .font(RelicTheme.labelFont)
                    if version.isCurrent {
                        Text(verbatim: " · current")
                            .font(RelicTheme.bodyFont)
                            .foregroundStyle(.secondary)
                    }
                }
                .fixedSize()
                Text(version.changedBy)
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            Text(verbatim: "\(changeWord) \(date)")
                .font(RelicTheme.metaFont)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        // With the form's own padding, 50 points.
        .frame(minHeight: 34)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText))
    }

    private var title: String {
        version.version.map { "Version \($0)" } ?? "Earlier version"
    }

    /// For an earlier version the CLI gives the change that ended it, and for the current one who
    /// set it and when.
    private var changeWord: String {
        switch version.changeType {
        case .current: "Set"
        case .updated: "Replaced"
        case .restored: "Replaced by a restore"
        case .deleted: "Deleted"
        }
    }

    private var spokenText: String {
        var parts = [title]
        if version.isCurrent { parts.append("current") }
        parts.append(
            "\(changeWord.lowercased()) \(VaultFormat.longDayAndTime(version.changedAt)) by \(version.changedBy)"
        )
        return parts.joined(separator: ", ")
    }
}

/// One version's value, for the 30 seconds that the store holds it.
private struct VersionValuePopover: View {
    let environment: AppEnvironment
    let context: SecretContext
    let version: Int

    var body: some View {
        if case .shown(.version(version, context.ref, let value), let until) = environment.projects.values.state {
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 8) {
                    Text(verbatim: "Version \(version)")
                        .font(.system(size: 13, weight: .semibold))
                    ValueCountdown(until: until)
                    Spacer(minLength: 8)
                    Button("Copy") {
                        environment.actions.copyVersion(version, of: context)
                    }
                    .controlSize(.small)
                    .accessibilityLabel("Copy Value")
                }
                RevealedValueView(value: value)
            }
            .padding(.vertical, 10)
            .padding(.horizontal, 12)
            .frame(width: 330)
        }
    }
}

/// Two bars in the place of a version while the history loads.
private struct SecretVersionSkeletonRow: View {
    private static let titleWidths: [CGFloat] = [72, 64, 68]
    private static let personWidths: [CGFloat] = [86, 92, 80]
    private static let dateWidths: [CGFloat] = [178, 150, 164]
    private static let opacities: [Double] = [1, 0.72, 0.44]

    let index: Int
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                bar(width: Self.titleWidths[index], height: 9)
                Spacer(minLength: 8)
                bar(width: Self.personWidths[index], height: 9)
            }
            .frame(height: 16)
            bar(width: Self.dateWidths[index], height: 8)
                .frame(height: 15)
        }
        .frame(minHeight: 34)
        .opacity(Self.opacities[index])
    }

    private func bar(width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}
