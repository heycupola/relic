import AppKit
import RelicDesktopCore
import SwiftUI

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
        return NSApp.sendAction(selector, to: nil, from: nil)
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
        VStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 30, weight: .regular))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(title).font(.headline)
            Text(message)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 420)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                if let secondary {
                    Button(secondary.label, action: secondary.action)
                }
                if let primary {
                    Button(action: primary.action) {
                        HStack(spacing: 6) {
                            Text(primary.label)
                            KeyCap(text: primary.keys)
                        }
                    }
                    .buttonStyle(.borderedProminent)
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
    let label: String

    var body: some View {
        VStack(spacing: 10) {
            ProgressView().controlSize(.regular)
            Text(label).font(.callout).foregroundStyle(.secondary)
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
                .frame(width: 28, height: 28)
                .background(RoundedRectangle(cornerRadius: 7).fill(isSelected ? Color.accentColor.opacity(0.25) : Color.primary.opacity(0.06)))
                .foregroundStyle(isSelected ? Color.accentColor : Color.secondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(.body.weight(.medium))
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let expiry = expiryLabel {
                Label(expiry.title, systemImage: expiry.symbol)
                    .font(.callout.monospacedDigit())
                    .foregroundStyle(expiry.tint)
                    .lineLimit(1)
                    .fixedSize()
                    .help(expiry.detail)
            }
            if item.linkCount > 0 {
                Label("\(item.linkCount)", systemImage: "link")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .labelStyle(.titleAndIcon)
                    .accessibilityHidden(true)
            }
            Text("r\(item.revision)")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(RoundedRectangle(cornerRadius: 8).fill(isSelected ? Color.accentColor.opacity(0.14) : .clear))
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
        let warning: Color = colorScheme == .dark ? .orange : Color(red: 0.58, green: 0.29, blue: 0.02)
        let overdue: Color = colorScheme == .dark ? Color(red: 1, green: 0.5, blue: 0.49)
                                                   : Color(red: 0.7, green: 0.14, blue: 0.1)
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
