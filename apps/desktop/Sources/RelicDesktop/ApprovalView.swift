import AppKit
import RelicDesktopCore
import SwiftUI

@MainActor
final class ApprovalPanelController: NSObject, NSWindowDelegate {
    private let presentation: ApprovalPresentation
    private let actions: ApprovalActions
    private var panel: NSPanel?

    init(presentation: ApprovalPresentation, actions: ApprovalActions) {
        self.presentation = presentation
        self.actions = actions
    }

    func show() {
        let panel = panel ?? makePanel()
        self.panel = panel
        position(panel)
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        panel?.orderOut(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        actions.deny()
        return false
    }

    private func makePanel() -> NSPanel {
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 600, height: 560),
            styleMask: [.titled, .fullSizeContentView, .closable],
            backing: .buffered,
            defer: true
        )
        panel.title = "Relic approval"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .utilityWindow
        panel.setAccessibilityLabel("Relic approval request")
        panel.delegate = self
        panel.standardWindowButton(.miniaturizeButton)?.isHidden = true
        panel.standardWindowButton(.zoomButton)?.isHidden = true

        let effect = NSVisualEffectView()
        effect.material = .popover
        effect.blendingMode = .behindWindow
        effect.state = .active
        let hosting = NSHostingView(
            rootView: ApprovalView(presentation: presentation, actions: actions)
        )
        hosting.translatesAutoresizingMaskIntoConstraints = false
        effect.addSubview(hosting)
        NSLayoutConstraint.activate([
            hosting.leadingAnchor.constraint(equalTo: effect.leadingAnchor),
            hosting.trailingAnchor.constraint(equalTo: effect.trailingAnchor),
            hosting.topAnchor.constraint(equalTo: effect.topAnchor),
            hosting.bottomAnchor.constraint(equalTo: effect.bottomAnchor),
        ])
        panel.contentView = effect
        return panel
    }

    private func position(_ panel: NSPanel) {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
        guard let frame = screen?.visibleFrame else {
            panel.center()
            return
        }
        let size = panel.frame.size
        let origin = NSPoint(
            x: frame.midX - size.width / 2,
            y: frame.midY - size.height / 2
        )
        panel.setFrameOrigin(origin)
    }
}

struct ApprovalView: View {
    let presentation: ApprovalPresentation
    let actions: ApprovalActions
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let request = presentation.request {
                content(request)
            } else {
                Color.clear
            }
        }
        .frame(width: 600, height: 560)
    }

    private func content(_ request: ApprovalPromptRequest) -> some View {
        VStack(spacing: 0) {
            header
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    commandSection(request)
                    keyNamesSection(request)
                    contextSection(request)
                    warningSection(request)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider()
            footer(request)
        }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            RelicMark(size: 30)
            VStack(alignment: .leading, spacing: 4) {
                Text("Approve command with secrets?")
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                Text("An AI agent asked Relic to run this command. Nothing has been decrypted yet.")
                    .font(RelicTheme.bodyFont)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if presentation.waitingCount > 0 {
                Text("\(presentation.waitingCount) waiting")
                    .font(RelicTheme.metaFont)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(.quaternary))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(text)
            .font(RelicTheme.labelFont)
            .foregroundStyle(.primary)
    }

    private func commandSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            sectionLabel(
                "Command · \(request.command.count) argument\(request.command.count == 1 ? "" : "s")"
            )
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(request.command.enumerated()), id: \.offset) { index, argument in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("[\(index)]")
                            .font(RelicTheme.monoDataFont)
                            .foregroundStyle(.tertiary)
                            .frame(minWidth: 28, alignment: .trailing)
                        Text(ApprovalDisplay.quote(argument))
                            .font(RelicTheme.monoDataFont)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(RelicTheme.groupBackground(for: colorScheme))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(RelicTheme.groupBorder(for: colorScheme), lineWidth: 1)
            )
        }
    }

    private func keyNamesSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                sectionLabel("Key names")
                Spacer(minLength: 8)
                Text(ApprovalDisplay.keyNamesText(request.keyNames))
                    .font(RelicTheme.monoDataFont)
                    .foregroundStyle(request.keyNames == nil ? .secondary : .primary)
                    .textSelection(.enabled)
                    .multilineTextAlignment(.trailing)
                    .fixedSize(horizontal: false, vertical: true)
            }
            // A reviewed run gets fewer keys than the place holds, and says what the agent sees of it.
            ForEach(ApprovalDisplay.reviewedRunLines(request), id: \.self) { line in
                Text(verbatim: line)
                    .font(RelicTheme.monoDataFont)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func contextSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(spacing: 0) {
            contextRow("Working directory", ApprovalDisplay.quote(request.cwd), mono: true)
            Divider()
            contextRow("Environment", ApprovalDisplay.quote(request.environment), mono: true)
            Divider()
            contextRow("Folder", ApprovalDisplay.folderText(request), mono: true)
            Divider()
            contextRow("Scope", request.scope.map(ApprovalDisplay.quote) ?? "(all)", mono: true)
            Divider()
            contextRow(
                "Project ID",
                request.projectId.map(ApprovalDisplay.quote)
                    ?? "(bound to RELIC_SERVICE_TOKEN, resolved by the server)",
                mono: true
            )
            Divider()
            contextRow("Credentials", ApprovalDisplay.credentialLabel(request.credentialSource))
            Divider()
            contextRow(
                "Env-dump check",
                request.allowDangerousEnvDump
                    ? "TURNED OFF by the operator (RELIC_MCP_ALLOW_DANGEROUS_ENV_DUMP)"
                    : "on",
                tint: request.allowDangerousEnvDump ? RelicTheme.warning(for: colorScheme) : nil
            )
            Divider()
            contextRow("Timeout", "\(Int(request.timeoutSeconds))s")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 2)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(RelicTheme.groupBackground(for: colorScheme))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(RelicTheme.groupBorder(for: colorScheme), lineWidth: 1)
        )
    }

    private func contextRow(
        _ label: String,
        _ value: String,
        mono: Bool = false,
        tint: Color? = nil
    ) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label)
                .font(RelicTheme.bodyFont)
                .foregroundStyle(.secondary)
            Spacer(minLength: 12)
            Text(value)
                .font(mono ? RelicTheme.monoDataFont : RelicTheme.bodyFont)
                .foregroundStyle(tint ?? .primary)
                .multilineTextAlignment(.trailing)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 5)
    }

    private func warningSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if ApprovalDisplay.hasEscapedCharacters(in: request) {
                StatusBanner(
                    kind: .warning,
                    symbol: "exclamationmark.triangle.fill",
                    message: "Some values contain non-ASCII or invisible characters, shown as \\u{...}."
                )
            }
            let baseWarning = "Approval covers this request, not the code it loads. Scripts, config files and binaries on PATH can change after you approve. Approval is not a sandbox."
            let fullWarning = request.allowSession
                ? "\(baseWarning)\nAllow for session repeats this exact request without asking for \(request.sessionMinutes) min."
                : baseWarning
            StatusBanner(
                kind: .warning,
                symbol: "exclamationmark.shield",
                message: fullWarning
            )
        }
    }

    private func footer(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let error = presentation.authError {
                StatusBanner(
                    kind: .error,
                    symbol: "exclamationmark.triangle.fill",
                    message: error
                )
            }
            HStack(spacing: 8) {
                Button("Deny") { actions.deny() }
                    .keyboardShortcut(.cancelAction)
                Spacer()
                if presentation.isAuthenticating {
                    DotSpinner(shape: .atom)
                    Text("Waiting for Touch ID or your login password…")
                        .font(RelicTheme.bodyFont)
                        .foregroundStyle(.secondary)
                } else {
                    if request.allowSession {
                        Button("Allow for session") { actions.allowSession() }
                    }
                    Button("Allow once") { actions.allowOnce() }
                        .buttonStyle(.borderedProminent)
                        .tint(RelicTheme.electric)
                        .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}
