import RelicDesktopCore
import SwiftUI

/// An environment's own page: what is set for the environment as a whole.
struct EnvironmentPageView: View {
    let environment: AppEnvironment
    let project: Project
    let listed: ProjectEnvironment

    var body: some View {
        let commands = EnvironmentCommands(environment: environment, project: project, listed: listed)
        Form {
            Section {
                policyRow(change: commands.rotationPolicy())
                if listed.isProtected == true {
                    LabeledContent("Protected") {
                        Text("Reading a value needs a grant")
                            .foregroundStyle(.secondary)
                    }
                }
            } header: {
                header(more: commands.moreMenu)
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
}
