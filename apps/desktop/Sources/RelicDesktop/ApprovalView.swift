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
                VStack(alignment: .leading, spacing: 14) {
                    commandSection(request)
                    keyNamesSection(request)
                    contextSection(request)
                    warningSection(request)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider()
            footer(request)
        }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "touchid")
                .font(.system(size: 28, weight: .regular))
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text("Approve command with secrets?")
                    .font(.headline)
                Text("An AI agent asked Relic to run this command. Nothing has been decrypted yet.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if presentation.waitingCount > 0 {
                Text("\(presentation.waitingCount) waiting")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(.quaternary))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
    }

    private func commandSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            sectionLabel(
                "Command (\(request.command.count) argument\(request.command.count == 1 ? "" : "s"), exact)"
            )
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(request.command.enumerated()), id: \.offset) { index, argument in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("[\(index)]")
                            .font(.caption.monospaced())
                            .foregroundStyle(.tertiary)
                            .frame(minWidth: 28, alignment: .trailing)
                        Text(ApprovalDisplay.quote(argument))
                            .font(.callout.monospaced())
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.05)))
        }
    }

    private func keyNamesSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            sectionLabel("Key names")
            Text(ApprovalDisplay.keyNamesText(request.keyNames))
                .font(.callout.monospaced())
                .foregroundStyle(request.keyNames == nil ? .secondary : .primary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func contextSection(_ request: ApprovalPromptRequest) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
            row("Working directory", ApprovalDisplay.quote(request.cwd), mono: true)
            row("Environment", ApprovalDisplay.quote(request.environment), mono: true)
            row("Folder", request.folder.map(ApprovalDisplay.quote) ?? "(all)", mono: true)
            row("Scope", request.scope.map(ApprovalDisplay.quote) ?? "(all)", mono: true)
            row(
                "Project ID",
                request.projectId.map(ApprovalDisplay.quote)
                    ?? "(bound to RELIC_SERVICE_TOKEN, resolved by the server)",
                mono: true
            )
            row("Credentials", ApprovalDisplay.credentialLabel(request.credentialSource))
            row(
                "Env-dump check",
                request.allowDangerousEnvDump
                    ? "TURNED OFF by the agent (allowDangerousEnvDump)"
                    : "on",
                tint: request.allowDangerousEnvDump ? .orange : nil
            )
            row("Timeout", "\(Int(request.timeoutSeconds))s")
        }
    }

    private func row(
        _ label: String,
        _ value: String,
        mono: Bool = false,
        tint: Color? = nil
    ) -> some View {
        GridRow(alignment: .firstTextBaseline) {
            Text(label)
                .font(.callout)
                .foregroundStyle(.secondary)
                .gridColumnAlignment(.trailing)
            Text(value)
                .font(mono ? .callout.monospaced() : .callout)
                .foregroundStyle(tint ?? .primary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func warningSection(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if containsEscapedCharacters(request) {
                Label(
                    "Some values contain non-ASCII or invisible characters, shown as \\u{...}.",
                    systemImage: "exclamationmark.triangle.fill"
                )
                .font(.caption)
                .foregroundStyle(.orange)
            }
            Text("Approval covers this request, not the code it loads. Scripts, config files and binaries on PATH can change after you approve. Approval is not a sandbox.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if request.allowSession {
                Text("\"Allow for session\" lets this exact request run again without asking for \(request.sessionMinutes) min.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func footer(_ request: ApprovalPromptRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let error = presentation.authError {
                Label(error, systemImage: "exclamationmark.triangle.fill")
                    .font(.callout)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 10) {
                if presentation.isAuthenticating {
                    ProgressView().controlSize(.small)
                    Text("Waiting for Touch ID or your login password…")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Deny") { actions.deny() }
                        .keyboardShortcut(.cancelAction)
                } else {
                    Button("Deny") { actions.deny() }
                        .keyboardShortcut(.cancelAction)
                    Spacer()
                    if request.allowSession {
                        Button("Allow for session") { actions.allowSession() }
                    }
                    Button("Allow once") { actions.allowOnce() }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func containsEscapedCharacters(_ request: ApprovalPromptRequest) -> Bool {
        var values = request.command + [request.cwd, request.environment]
        if let folder = request.folder { values.append(folder) }
        if let scope = request.scope { values.append(scope) }
        if let projectId = request.projectId { values.append(projectId) }
        if let keyNames = request.keyNames { values.append(contentsOf: keyNames) }
        return values.contains(where: ApprovalDisplay.hasEscapedCharacters)
    }
}
