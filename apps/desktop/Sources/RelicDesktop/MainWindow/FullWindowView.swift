import RelicDesktopCore
import SwiftUI

/// What the window shows while there is no list: locked, waiting for Touch ID, failed, or not
/// set up. The mark, the title and the message are the same views at the same place in all four,
/// so going from one to the next moves nothing.
struct FullWindowView: View {
    private static let lockedMessage = "Unlocking loads names, not values.\nA value is decrypted only when you ask for it."
    private static let setupMessage = "Relic Desktop runs only the file you trust here, with no shell.\nIn Terminal, `which relic` prints its path."

    let environment: AppEnvironment
    let phase: VaultStore.Phase

    var body: some View {
        GeometryReader { proxy in
            VStack(spacing: 0) {
                RelicMark(size: 52)
                Text(title)
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                    .lineLimit(1)
                    .padding(.top, 18)
                    .accessibilityAddTraits(.isHeader)
                // Two lines are always there, so a short message leaves the button where it is.
                Text(InlineCode.attributed(message))
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2...4)
                    .frame(maxWidth: 440)
                    .padding(.top, 5)
                controls
                    .padding(.top, 14)
            }
            .padding(.horizontal, 24)
            // A little above the middle at every window size.
            .padding(.top, max(0, proxy.size.height * 0.44 - 86))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        // The height above is the whole window's, with its title bar.
        .ignoresSafeArea()
        // An empty toolbar keeps the title bar as tall as it is over the list, so the window's
        // buttons don't jump when the vault unlocks.
        .toolbar {
            ToolbarItem {
                Spacer()
            }
        }
    }

    private var title: String {
        switch phase {
        case .locked(let error?) where error != .authenticationCancelled: error.title
        case .failed(let error): error.title
        case .needsSetup(let error): error?.title ?? "Connect the Relic CLI"
        // After a cancelled prompt the plain locked screen is enough.
        case .locked, .authenticating, .loading, .ready: "Locked"
        }
    }

    private var message: String {
        switch phase {
        case .locked(let error?) where error != .authenticationCancelled: error.message
        case .failed(let error): error.message
        case .needsSetup: Self.setupMessage
        case .locked, .authenticating, .loading, .ready: Self.lockedMessage
        }
    }

    @ViewBuilder
    private var controls: some View {
        switch phase {
        case .needsSetup(let error):
            SetupControls(environment: environment, error: error)
        case .authenticating:
            DotSpinner(shape: .atom, size: 30, label: "Waiting for authentication")
                .foregroundStyle(.secondary)
        case .failed:
            primaryButton("Reload") { environment.reload() }
        case .locked, .loading, .ready:
            primaryButton("Unlock") { environment.unlock() }
        }
    }

    private func primaryButton(_ title: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .frame(minWidth: RelicTheme.largeButtonLabelWidth(110))
        }
        .buttonStyle(.borderedProminent)
        .tint(RelicTheme.electric)
        .controlSize(.large)
        .keyboardShortcut(.defaultAction)
        .frame(height: 30)
    }
}
