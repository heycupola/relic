import AppKit
import RelicDesktopCore
import SwiftUI

enum RelicTheme {
    /// Electric violet (#6E56CF) for primary actions only.
    static let electric = Color(red: 0x6E / 255.0, green: 0x56 / 255.0, blue: 0xCF / 255.0)

    static func selectionBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0x35 / 255.0, green: 0x29 / 255.0, blue: 0x56 / 255.0)
            : Color(red: 0xF0 / 255.0, green: 0xED / 255.0, blue: 0xFC / 255.0)
    }

    static func selectionForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0xE1 / 255.0, green: 0xDA / 255.0, blue: 0xFF / 255.0)
            : Color(red: 0x50 / 255.0, green: 0x39 / 255.0, blue: 0xA6 / 255.0)
    }

    static func glyphBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.08)
            : Color(red: 0xF2 / 255.0, green: 0xF2 / 255.0, blue: 0xF5 / 255.0)
    }

    static func glyphForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0xE1 / 255.0, green: 0xDA / 255.0, blue: 0xFF / 255.0)
            : Color(red: 0x60 / 255.0, green: 0x46 / 255.0, blue: 0xBF / 255.0)
    }

    /// The tile beside an item's name in the detail pane. `glyphBackground` disappears on the
    /// window background, so in light mode this one is white with an edge and a shadow.
    static func glyphRaisedBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color.white.opacity(0.08) : Color.white
    }

    /// Bars and tiles that hold the place of rows while they load.
    static func skeleton(for scheme: ColorScheme) -> Color {
        Color.primary.opacity(scheme == .dark ? 0.085 : 0.075)
    }

    static func success(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0x4A / 255.0, green: 0xD2 / 255.0, blue: 0x95 / 255.0)
            : Color(red: 0x17 / 255.0, green: 0x67 / 255.0, blue: 0x46 / 255.0)
    }

    static func successBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0x17 / 255.0, green: 0x67 / 255.0, blue: 0x46 / 255.0).opacity(0.22)
            : Color(red: 0xE5 / 255.0, green: 0xF6 / 255.0, blue: 0xEE / 255.0)
    }

    static func warning(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0xF5 / 255.0, green: 0xB9 / 255.0, blue: 0x5B / 255.0)
            : Color(red: 0x82 / 255.0, green: 0x50 / 255.0, blue: 0x0E / 255.0)
    }

    static func warningBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0x82 / 255.0, green: 0x50 / 255.0, blue: 0x0E / 255.0).opacity(0.26)
            : Color(red: 0xFF / 255.0, green: 0xF4 / 255.0, blue: 0xDF / 255.0)
    }

    static func error(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0xFF / 255.0, green: 0x80 / 255.0, blue: 0x7E / 255.0)
            : Color(red: 0xA7 / 255.0, green: 0x31 / 255.0, blue: 0x30 / 255.0)
    }

    static func errorBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0xA7 / 255.0, green: 0x31 / 255.0, blue: 0x30 / 255.0).opacity(0.26)
            : Color(red: 0xFE / 255.0, green: 0xEE / 255.0, blue: 0xEE / 255.0)
    }

    static func groupBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? Color.white.opacity(0.05) : Color(nsColor: .controlBackgroundColor)
    }

    static func groupBorder(for scheme: ColorScheme) -> Color {
        Color(nsColor: .separatorColor)
    }

    static let titleFont = Font.system(size: 17, weight: .semibold)
    static let titleTracking: CGFloat = -0.425
    static let bodyFont = Font.system(size: 13, weight: .regular)
    static let labelFont = Font.system(size: 13, weight: .medium)
    static let metaFont = Font.system(size: 12, weight: .regular)
    static let monoDataFont = Font.system(size: 12, weight: .regular, design: .monospaced)
    static let placeholderFont = Font.system(size: 15, weight: .medium)
    /// A secret's key in its header and in a sheet's title.
    static let keyTitleFont = Font.system(size: 14, weight: .semibold, design: .monospaced)

    /// The label width that makes a large bordered button at least `width` wide. The button's
    /// shape follows its label, and the system adds about 14 points on each side of it.
    static func largeButtonLabelWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 28)
    }

    /// The same for a small bordered button, where the system adds about 8 points on each side.
    static func smallButtonLabelWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 16)
    }
}

/// The label of a button that gives its place to dots while the button's work runs.
/// The title stays in the layout, so the button keeps its width.
struct BusyLabel: View {
    let title: String
    let isBusy: Bool
    let shape: DotShape
    var size: CGFloat = 16
    /// White for a prominent button. A plain bordered one takes `.secondary`.
    var dotColor = Color.white
    /// What VoiceOver says while the dots show.
    let busyLabel: String

    var body: some View {
        Text(title)
            .opacity(isBusy ? 0 : 1)
            .accessibilityHidden(isBusy)
            .overlay {
                if isBusy {
                    DotSpinner(shape: shape, size: size, label: busyLabel)
                        .foregroundStyle(dotColor)
                }
            }
    }
}

/// Sets text between backticks in the monospaced font and drops the backticks. Nothing else is
/// read as Markdown, so a message from the CLI can't turn into a link or lose its underscores.
enum InlineCode {
    static func attributed(_ text: String) -> AttributedString {
        let parts = text.split(separator: "`", omittingEmptySubsequences: false)
        // An even number of parts means a backtick without its pair.
        guard parts.count > 1, parts.count % 2 == 1 else { return AttributedString(text) }
        let codeFont: Font = RelicTheme.monoDataFont
        var result = AttributedString()
        for (index, part) in parts.enumerated() {
            var run = AttributedString(String(part))
            if index % 2 == 1 { run.swiftUI.font = codeFont }
            result.append(run)
        }
        return result
    }
}

/// Locally packaged Relic mark matching apps/web/public/relic-logo-dark.svg.
struct RelicMark: View {
    var size: CGFloat = 30

    var body: some View {
        let radius = size * (7.0 / 30.0)
        ZStack {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(Color(red: 0x0E / 255.0, green: 0x0E / 255.0, blue: 0x0E / 255.0))
            RelicGlyphShape()
                .fill(Color(red: 0xFA / 255.0, green: 0xFA / 255.0, blue: 0xF9 / 255.0))
        }
        .frame(width: size, height: size)
        .overlay(
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(Color.white.opacity(0.12), lineWidth: 0.5)
        )
        .accessibilityHidden(true)
    }
}

private struct RelicGlyphShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 512.0
        let sy = rect.height / 512.0
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy)
        }
        var path = Path()
        path.move(to: p(106, 406))
        path.addLine(to: p(106, 106))
        path.addLine(to: p(406, 106))
        path.addLine(to: p(406, 406))
        path.addLine(to: p(223, 406))
        path.addLine(to: p(223, 223))
        path.addLine(to: p(289, 223))
        path.addLine(to: p(289, 340))
        path.addLine(to: p(340, 340))
        path.addLine(to: p(340, 172))
        path.addLine(to: p(172, 172))
        path.addLine(to: p(172, 406))
        path.closeSubpath()
        return path
    }
}

struct StatusBanner: View {
    enum Kind { case success, warning, error }

    let kind: Kind
    let symbol: String
    let message: String
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: symbol)
                .foregroundStyle(foreground)
                .accessibilityHidden(true)
            Text(message)
                .font(RelicTheme.metaFont)
                .foregroundStyle(foreground)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(background))
        .accessibilityElement(children: .combine)
    }

    private var foreground: Color {
        switch kind {
        case .success: RelicTheme.success(for: colorScheme)
        case .warning: RelicTheme.warning(for: colorScheme)
        case .error: RelicTheme.error(for: colorScheme)
        }
    }

    private var background: Color {
        switch kind {
        case .success: RelicTheme.successBackground(for: colorScheme)
        case .warning: RelicTheme.warningBackground(for: colorScheme)
        case .error: RelicTheme.errorBackground(for: colorScheme)
        }
    }
}

/// Routes key-down events for one window before the field editor sees them, so arrow keys,
/// Return and shortcuts behave identically in the menu bar window and the floating palette.
struct KeyEventMonitor: NSViewRepresentable {
    var handler: (NSEvent) -> Bool

    func makeNSView(context: Context) -> MonitorView {
        let view = MonitorView()
        view.handler = handler
        return view
    }

    func updateNSView(_ view: MonitorView, context: Context) {
        view.handler = handler
    }

    final class MonitorView: NSView {
        var handler: ((NSEvent) -> Bool)?
        private var monitor: Any?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
            guard window != nil else { return }
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                nonisolated(unsafe) let event = event
                let handled = MainActor.assumeIsolated { self?.handle(event) ?? false }
                return handled ? nil : event
            }
        }

        private func handle(_ event: NSEvent) -> Bool {
            guard let window, event.window === window, window.isKeyWindow, let handler else { return false }
            if let editor = window.firstResponder as? NSTextView, editor.hasMarkedText() { return false }
            return handler(event)
        }
    }
}

@MainActor
enum Key {
    static let returnKey: UInt16 = 36
    static let enter: UInt16 = 76
    static let escape: UInt16 = 53
    static let upArrow: UInt16 = 126
    static let downArrow: UInt16 = 125

    static func modifiers(_ event: NSEvent) -> NSEvent.ModifierFlags {
        event.modifierFlags.intersection([.command, .shift, .option, .control])
    }

    static func isReturn(_ event: NSEvent) -> Bool {
        event.keyCode == returnKey || event.keyCode == enter
    }

    /// Standard editing commands, sent explicitly because an accessory app has no visible Edit menu.
    static func handleEditing(_ event: NSEvent) -> Bool {
        let flags = modifiers(event)
        let selector: Selector? = switch (flags, event.charactersIgnoringModifiers?.lowercased()) {
        case (.command, "x"): #selector(NSText.cut(_:))
        case (.command, "c"): #selector(NSText.copy(_:))
        case (.command, "v"): #selector(NSText.paste(_:))
        case (.command, "a"): #selector(NSText.selectAll(_:))
        case (.command, "z"): Selector(("undo:"))
        case ([.command, .shift], "z"): Selector(("redo:"))
        default: nil
        }
        guard let selector else { return false }
        let wasSent = NSApp.sendAction(selector, to: nil, from: nil)
        // A menu says when it has sent Paste. Here there is none to say it.
        if wasSent, selector == #selector(NSText.paste(_:)) {
            NotificationCenter.default.post(name: PasteWatch.sentByKey, object: nil)
        }
        return wasSent
    }
}

struct KeyCap: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 10.5, weight: .medium, design: .rounded))
            .padding(.horizontal, 5)
            .padding(.vertical, 1.5)
            .background(RoundedRectangle(cornerRadius: 4).fill(.quaternary))
            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(.tertiary.opacity(0.6), lineWidth: 0.5))
            .foregroundStyle(.secondary)
    }
}

struct ShortcutHint: View {
    let keys: String
    let label: String

    var body: some View {
        HStack(spacing: 4) {
            KeyCap(text: keys)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label), \(Self.spoken(keys))")
    }

    static func spoken(_ keys: String) -> String {
        keys.replacingOccurrences(of: "⌘", with: "Command ")
            .replacingOccurrences(of: "⇧", with: "Shift ")
            .replacingOccurrences(of: "⌥", with: "Option ")
            .replacingOccurrences(of: "⌃", with: "Control ")
            .replacingOccurrences(of: "↩", with: "Return")
            .replacingOccurrences(of: "↑↓", with: "Up and Down arrows")
    }
}

struct StateMessageView: View {
    var symbol: String
    var title: String
    var message: String
    var tint: Color = .secondary
    var primary: (label: String, keys: String, action: () -> Void)?
    var secondary: (label: String, action: () -> Void)?

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 8) {
                RelicMark(size: 30)
                Text("Relic")
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
            }
            .accessibilityHidden(true)

            VStack(spacing: 4) {
                Text(title)
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                Text(message)
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack(spacing: 8) {
                if let secondary {
                    Button(secondary.label, action: secondary.action)
                }
                if let primary {
                    Button(action: primary.action) {
                        HStack(spacing: 6) {
                            Text(primary.label)
                            Text(primary.keys)
                                .font(.system(size: 11, weight: .medium, design: .rounded))
                                .opacity(0.85)
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(RelicTheme.electric)
                    .accessibilityHint("Shortcut \(ShortcutHint.spoken(primary.keys))")
                }
            }
            .padding(.top, 4)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

struct LoadingView: View {
    let shape: DotShape
    let label: String

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 8) {
                RelicMark(size: 30)
                Text("Relic")
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
            }
            .accessibilityHidden(true)
            DotSpinner(shape: shape, size: 32)
            Text(label).font(RelicTheme.bodyFont).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label)
    }
}

struct ItemRow: View {
    let item: VaultItem
    let isSelected: Bool
    let now: Date
    @Environment(\.colorScheme) private var colorScheme

    private static let relative: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter
    }()

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: item.symbolName)
                .font(.system(size: 14, weight: .medium))
                .frame(width: 30, height: 30)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(isSelected ? RelicTheme.electric.opacity(colorScheme == .dark ? 0.3 : 0.14) : RelicTheme.glyphBackground(for: colorScheme))
                )
                .foregroundStyle(isSelected ? RelicTheme.selectionForeground(for: colorScheme) : RelicTheme.glyphForeground(for: colorScheme))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(RelicTheme.labelFont)
                    .foregroundStyle(isSelected ? RelicTheme.selectionForeground(for: colorScheme) : Color.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(subtitle)
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let expiry = expiryLabel {
                Label(expiry.title, systemImage: expiry.symbol)
                    .font(RelicTheme.metaFont.monospacedDigit())
                    .foregroundStyle(expiry.tint)
                    .lineLimit(1)
                    .fixedSize()
                    .help(expiry.detail)
            } else if isSelected {
                HStack(spacing: 4) {
                    Text("Copy Reference")
                        .font(RelicTheme.metaFont)
                        .foregroundStyle(RelicTheme.selectionForeground(for: colorScheme))
                    KeyCap(text: "↩")
                }
                .accessibilityHidden(true)
            }
            if item.linkCount > 0 {
                Label("\(item.linkCount)", systemImage: "link")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .labelStyle(.titleAndIcon)
                    .accessibilityHidden(true)
            }
            Text("r\(item.revision)")
                .font(RelicTheme.metaFont.monospacedDigit())
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(isSelected ? RelicTheme.selectionBackground(for: colorScheme) : .clear)
        )
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private var subtitle: String {
        "\(item.kindDisplayName) · Updated \(Self.relative.localizedString(for: item.updatedAt, relativeTo: now))"
    }

    private var expiryLabel: (title: String, symbol: String, tint: Color, detail: String)? {
        guard let expiry = item.expiry else { return nil }
        let status = expiry.status(at: now)
        let warning = RelicTheme.warning(for: colorScheme)
        let overdue = RelicTheme.error(for: colorScheme)
        if status == .unreadable {
            return ("Check certificate", "exclamationmark.triangle", warning, "Certificate expiry could not be verified.")
        }
        guard let date = expiry.date else { return nil }
        let day = date.formatted(date: .abbreviated, time: .omitted)
        let detail = "Expires \(date.formatted(date: .long, time: .shortened))"
            + (expiry.certificateUnreadable ? ". Part of the certificate could not be verified." : "")
        switch status {
        case .expired:
            return ("Expired \(day)", "exclamationmark.circle", overdue, detail)
        case .dueSoon:
            let remaining = Self.relative.localizedString(for: date, relativeTo: now)
            return ("Due \(remaining)", "clock", warning, detail)
        case .later:
            return ("Expires \(day)", "calendar", .secondary, detail)
        case .undated, .unreadable:
            return nil
        }
    }

    private var accessibilityText: String {
        let links = item.linkCount == 1 ? "1 link" : "\(item.linkCount) links"
        let expiry = expiryLabel.map { ", \($0.title). \($0.detail)" } ?? ""
        return "\(item.name), \(subtitle), revision \(item.revision), \(links)\(expiry)"
    }
}
