import RelicDesktopCore
import SwiftUI

/// Everything about one secret: where it is, its value behind "Show", what the list knows about
/// it, and its earlier versions. Only the value and the history load after it is selected.
struct SecretDetailView: View {
    let environment: AppEnvironment
    let context: SecretContext
    let now: Date

    var body: some View {
        let box = SecretValueBox(
            context: context, access: environment.projects.readAccess(to: context.ref),
            state: environment.projects.values.state, actions: environment.actions, now: now
        )
        let hasFacts = SecretFacts.hasRows(for: context)
        Form {
            // One group of one height: the row, then four lines for the value or what stands for it.
            Section {
                SecretValueRow(environment: environment, context: context, box: box, now: now)
                SecretValueWell(box: box)
            } header: {
                header
            } footer: {
                if !hasFacts { historyHeader }
            }
            if hasFacts {
                Section {
                    SecretFacts(context: context, now: now)
                } footer: {
                    historyHeader
                }
            }
            // Last, so that what loads late is under everything else.
            SecretHistoryRows(environment: environment, context: context)
        }
        .formStyle(.grouped)
        .modifier(DetailContentWidth())
    }

    /// The place stands directly over the value: "production" exists in every project.
    private var header: some View {
        let key = context.secret.key.display
        let project = context.project.name.display
        let place = "\(project) · \(context.place)"
        return DetailHeader(
            symbol: "ellipsis.rectangle",
            title: key,
            titleFont: RelicTheme.keyTitleFont,
            titleTracking: 0,
            subtitle: place,
            subtitleHelp: place,
            spokenText: "\(key), secret in \(project), \(context.place)",
            more: SecretCommands(environment: environment, context: context).moreMenu
        )
    }

    private var historyHeader: some View {
        SecretHistoryHeader(environment: environment, context: context)
    }
}
