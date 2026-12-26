import SwiftUI

/// The result of an action, over the page, so nothing under it moves.
struct ToastView: View {
    let message: String?
    /// The last message, so the text is still there while the toast fades out.
    @State private var lastMessage = ""
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let isShown = message != nil
        HStack(spacing: 7) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 16))
                .foregroundStyle(RelicTheme.success(for: colorScheme))
            Text(message ?? lastMessage)
                .font(RelicTheme.labelFont)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.leading, 10)
        .padding(.trailing, 13)
        .frame(height: 32)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(.separator, lineWidth: 0.5))
        .shadow(color: Color.black.opacity(0.18), radius: 20, y: 6)
        // The text is in place before the fade starts, so the capsule doesn't grow while it shows.
        .animation(nil, value: message)
        .padding(.horizontal, 20)
        .opacity(isShown ? 1 : 0)
        // A second copy changes nothing here, so it doesn't animate again.
        .animation(.easeOut(duration: isShown ? 0.15 : 0.2), value: isShown)
        .allowsHitTesting(false)
        // `showToast` already says the message to VoiceOver.
        .accessibilityHidden(true)
        .onChange(of: message) { _, newMessage in
            if let newMessage { lastMessage = newMessage }
        }
    }
}
