import RelicDesktopCore
import SwiftUI

/// An environment's own page: what is set for the environment as a whole, and who asks for its
/// values or may read them.
struct EnvironmentPageView: View {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment
    let now: Date

    var body: some View {
        let commands = EnvironmentCommands(environment: environment, project: project, listed: listed)
        Form {
            Section {
                policyRow(change: commands.rotationPolicy())
                protectionRow(change: commands.protection())
            } header: {
                header(more: commands.moreMenu)
            }
            // A CLI that doesn't report protection has no list of requests either. The project's
            // list loads it, for the numbers on its rows.
            if listed.isProtected != nil {
                AccessGroups(environment: environment, project: project, listed: listed, now: now)
            }
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
    }

    private func header(more: [[MenuEntry]]) -> some View {
        let name = listed.name.display
        let projectName = project.name.display
        return DetailHeader(
            symbol: "server.rack",
            title: name,
            subtitle: projectName,
            subtitleHelp: projectName,
            spokenText: "\(name), environment in \(projectName)",
            more: more
        )
    }

    /// "Change…" is there only for a person who may set a policy.
    private func policyRow(change: MenuEntry) -> some View {
        LabeledContent("Rotation policy") {
            HStack(spacing: 8) {
                if let policy {
                    Text(verbatim: policy)
                        .foregroundStyle(.secondary)
                }
                if change.isAllowed {
                    Button("Change…") {
                        change.perform()
                    }
                    .controlSize(.small)
                    .fixedSize()
                    .disabled(!change.isEnabled)
                }
            }
        }
    }

    /// A CLI that doesn't report protection doesn't report an environment's policy either, and
    /// "None" would then be a guess. The row has no value on such a CLI.
    private var policy: String? {
        if let days = listed.rotateEveryDays { return "Every \(Plural.count(days, "day"))" }
        return listed.isProtected == nil ? nil : "None"
    }

    /// The button is for a person who manages the project. Anybody else sees the row only while
    /// the environment is protected, because that is why they can't read its values.
    @ViewBuilder
    private func protectionRow(change: MenuEntry) -> some View {
        if let isProtected = listed.isProtected, isProtected || change.isAllowed {
            LabeledContent("Protection") {
                HStack(spacing: 8) {
                    Text(isProtected ? "Reading a value needs a grant" : "Off")
                        .foregroundStyle(.secondary)
                    if change.isAllowed {
                        protectionButton(change, isProtected: isProtected)
                    }
                }
            }
        }
    }

    /// Removing protection asks for Touch ID or the login password first. Protecting asks nothing.
    private func protectionButton(_ change: MenuEntry, isProtected: Bool) -> some View {
        let isRunning = environment.actions.busy == .settingProtection(listed.id)
        let dots = isProtected
            ? GuardedDots(environment.projects.guarded, command: .bits, label: "Removing protection")
            : GuardedDots(nil, command: .bits, label: "Protecting")
        return Button {
            if !isRunning { change.perform() }
        } label: {
            BusyLabel(
                title: change.title, isBusy: isRunning, shape: dots.shape, size: 14, dotColor: .secondary,
                busyLabel: dots.label
            )
        }
        .controlSize(.small)
        .fixedSize()
        .disabled(!isRunning && !change.isEnabled)
        .accessibilityLabel(Text(verbatim: isRunning ? dots.label : (isProtected ? "Remove protection" : "Protect")))
    }
}
