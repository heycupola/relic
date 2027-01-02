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
            contentRect: NSRect(x: 0, y: 0, width: 600, height: 640),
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
            switch presentation.subject {
            case .run(let request): content(request)
            case .pass(let pass): content(pass)
            case nil: Color.clear
            }
        }
        .frame(width: 600, height: 640)
    }

    private func content(_ request: ApprovalPromptRequest) -> some View {
        VStack(spacing: 0) {
            header(
                "Approve command with secrets?",
                "An AI agent asked Relic to run this command. Nothing has been decrypted yet."
            )
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    commandSection(request.command, title: "Command")
                    keyNamesSection(request)
                    contextSection(request)
                    warningSection(request)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider()
            footer(allow: "Allow once", allowsSession: request.allowSession)
        }
    }

    private func content(_ pass: PassPromptRequest) -> some View {
        VStack(spacing: 0) {
            header(
                "Approve job pass?",
                "While the pass is active, an AI agent can run these commands with secrets and without asking you again."
            )
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    group {
                        contextRow("Ends after", ApprovalDisplay.minutesText(pass.minutes))
                        Divider()
                        contextRow("Runs", "\(pass.runs) in total")
                        Divider()
                        contextRow(
                            "When this Mac sleeps",
                            pass.endsOnSleep ? "The pass ends" : "The pass stays active",
                            tint: pass.endsOnSleep ? nil : RelicTheme.warning(for: colorScheme)
                        )
                        Divider()
                        contextRow("Working directory", ApprovalDisplay.quote(pass.cwd), mono: true)
                        Divider()
                        contextRow("Project ID", ApprovalDisplay.quote(pass.projectId), mono: true)
                    }
                    ForEach(Array(pass.commands.enumerated()), id: \.offset) { index, command in
                        commandSection(command.command, title: "Command \(index + 1) of \(pass.commands.count)")
                        group {
                            let rows = ApprovalDisplay.passRows(command, reviewed: pass.reviewed)
                            ForEach(Array(rows.enumerated()), id: \.offset) { position, row in
                                if position > 0 { Divider() }
                                contextRow(row.label, row.text)
                            }
                        }
                    }
                    if ApprovalDisplay.hasEscapedCharacters(in: pass) { escapedBanner }
                    StatusBanner(
                        kind: .warning,
                        symbol: "exclamationmark.shield",
                        message: "The agent can change the scripts that these commands load while the pass is active. End it at any time with `relic agent end`."
                    )
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider()
            footer(allow: "Approve pass", allowsSession: false)
        }
    }

    private func group<Rows: View>(@ViewBuilder _ rows: () -> Rows) -> some View {
        VStack(spacing: 0, content: rows)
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

    private func header(_ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            RelicMark(size: 30)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(RelicTheme.titleFont)
                    .tracking(RelicTheme.titleTracking)
                Text(detail)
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

    private func commandSection(_ command: [String], title: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            sectionLabel(
                "\(title) · \(command.count) argument\(command.count == 1 ? "" : "s")"
            )
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(command.enumerated()), id: \.offset) { index, argument in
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
    }

    private func contextSection(_ request: ApprovalPromptRequest) -> some View {
        group {
            // First, so that they show without scrolling.
            ForEach(ApprovalDisplay.runRows(request), id: \.label) { row in
                contextRow(row.label, row.text)
                Divider()
            }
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
            if ApprovalDisplay.hasEscapedCharacters(in: request) { escapedBanner }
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

    private var escapedBanner: some View {
        StatusBanner(
            kind: .warning,
            symbol: "exclamationmark.triangle.fill",
            message: "Some values contain non-ASCII or invisible characters, shown as \\u{...}."
        )
    }

    private func footer(allow: String, allowsSession: Bool) -> some View {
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
                    if allowsSession {
                        Button("Allow for session") { actions.allowSession() }
                    }
                    Button(allow) { actions.allowOnce() }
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
