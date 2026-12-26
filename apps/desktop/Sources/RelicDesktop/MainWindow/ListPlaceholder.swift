import SwiftUI

/// One text in the middle of the list column, with a button when there is a next step.
struct ListPlaceholder: View {
    struct Action {
        let title: String
        /// Only a button that creates something is violet.
        var isProminent = false
        let perform: @MainActor () -> Void
    }

    let title: String
    var message: String?
    var action: Action?

    var body: some View {
        VStack(spacing: 0) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(2)
                .truncationMode(.middle)
            if let message {
                Text(message)
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(4)
                    .frame(maxWidth: 230)
                    .padding(.top, 3)
                    // Four lines can cut a long sentence of the CLI.
                    .help(message)
            }
            if let action {
                button(action)
                    .padding(.top, 12)
            }
        }
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder
    private func button(_ action: Action) -> some View {
        if action.isProminent {
            Button(action.title, action: action.perform)
                .buttonStyle(.borderedProminent)
                .tint(RelicTheme.electric)
        } else {
            Button(action.title, action: action.perform)
        }
    }
}
