import RelicDesktopCore
import SwiftUI

/// The "Rotation" group of a project's page: the secrets that are overdue or due soon, in every
/// environment. It is there from the start, so the report has a place to arrive in.
struct ProjectRotationSection: View {
    let environment: AppEnvironment
    let project: Project
    let now: Date

    var body: some View {
        Section {
            rows
        } header: {
            Text("Rotation")
        }
    }

    @ViewBuilder
    private var rows: some View {
        let rotation = environment.projects.rotations[project.id]
        switch rotation?.state {
        case .ready?:
            let due = rotation?.due ?? []
            if due.isEmpty {
                Text(rotation?.hasPolicies == true ? "Nothing is due" : "No rotation policies")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(due) { secret in
                    DueSecretRow(secret: secret, now: now) {
                        environment.actions.reveal(secret.ref)
                    }
                }
            }
        case .failed(let error)?:
            FailureBox(title: "Rotation state didn’t load", message: error.brief, fillsRow: true) {
                Task { await environment.projects.reloadRotation(ofProject: project.id) }
            }
        case .idle?, .loading?, nil:
            // Until the store has heard of the report, it is on its way.
            DueSecretSkeletonRow()
        }
    }
}

/// A secret that is due, with where it is. The whole row leads to the secret.
private struct DueSecretRow: View {
    let secret: DueSecret
    let now: Date
    let onOpen: @MainActor () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let text = RotationText(secret.rotation, environment: secret.environment.display, now: now)
        let phrase = text.duePhrase ?? ""
        Button(action: onOpen) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(secret.key.display)
                        .font(RelicTheme.monoDataFont)
                        .foregroundStyle(Color.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    HStack(spacing: 4) {
                        Text(verbatim: "\(place) ·")
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Text(verbatim: phrase)
                            .foregroundStyle(text.tone.color(for: colorScheme))
                            .lineLimit(1)
                            // A long place is cut before the words that say how late it is.
                            .layoutPriority(1)
                    }
                    .font(RelicTheme.metaFont)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(.tertiary)
            }
            // With the form's own padding, 50 points.
            .frame(minHeight: 34)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(secret.key.display)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(secret.key.display), \(place), \(phrase)"))
        .accessibilityAddTraits(.isButton)
    }

    /// "production", or "production/database" for a secret in a folder.
    private var place: String {
        secret.folder.map { "\(secret.environment.display)/\($0.display)" } ?? secret.environment.display
    }
}

/// Two bars in the place of the first due secret while the report loads.
private struct DueSecretSkeletonRow: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            bar(width: 150, height: 9)
                .frame(height: 16)
            bar(width: 188, height: 8)
                .frame(height: 15)
        }
        .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading rotation state")
    }

    private func bar(width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(RelicTheme.skeleton(for: colorScheme))
            .frame(width: width, height: height)
    }
}
