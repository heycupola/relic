import AppKit
import Observation
import RelicDesktopCore
import SwiftUI

@MainActor
@Observable
final class ApprovalPresentation {
    var request: ApprovalPromptRequest?
    var isAuthenticating = false
    var authError: String?
    var waitingCount = 0
}

struct ApprovalActions {
    let deny: @MainActor () -> Void
    let allowOnce: @MainActor () -> Void
    let allowSession: @MainActor () -> Void
}

/// Receives approval requests from `relic mcp`, shows them one at a time, and only answers
/// after Touch ID or the login password succeeds.
@MainActor
@Observable
final class ApprovalController {
    private struct Pending {
        let id: String
        let request: ApprovalPromptRequest
        let responder: ApprovalResponder
    }

    private static let maxWaiting = 4

    private let authenticator: any UserAuthenticating
    private let tickets: ConsentTickets
    let presentation = ApprovalPresentation()
    private var server: ApprovalSocketServer?
    private var queue: [Pending] = []
    private var active: Pending?
    private var timeoutTimer: Timer?
    private var panel: ApprovalPanelController?
    private(set) var isRunning = false
    private(set) var startError: String?

    init(authenticator: any UserAuthenticating = LocalAuthenticator(), tickets: ConsentTickets) {
        self.authenticator = authenticator
        self.tickets = tickets
    }

    func start() {
        guard server == nil else { return }
        let server = ApprovalSocketServer(tickets: tickets) { [weak self] incoming, responder in
            Task { @MainActor [weak self] in
                self?.enqueue(incoming, responder)
            }
        }
        self.server = server
        do {
            try server.start()
            isRunning = true
            startError = nil
        } catch {
            isRunning = false
            startError = Self.describe(error)
        }
    }

    func stop() {
        timeoutTimer?.invalidate()
        timeoutTimer = nil
        active?.responder.respond(.deny)
        for pending in queue {
            pending.responder.respond(.deny)
        }
        active = nil
        queue.removeAll()
        presentation.request = nil
        presentation.isAuthenticating = false
        presentation.authError = nil
        presentation.waitingCount = 0
        panel?.hide()
        server?.stop()
        server = nil
        isRunning = false
    }

    private func enqueue(_ incoming: IncomingApproval, _ responder: ApprovalResponder) {
        let pending = Pending(id: incoming.id, request: incoming.request, responder: responder)
        responder.setOnCancel { [weak self] in
            Task { @MainActor [weak self] in
                self?.cancelled(incoming.id)
            }
        }
        if active == nil {
            begin(pending)
        } else if queue.count < Self.maxWaiting {
            queue.append(pending)
            presentation.waitingCount = queue.count
        } else {
            responder.respond(.busy)
        }
    }

    private func begin(_ pending: Pending) {
        active = pending
        presentation.request = pending.request
        presentation.isAuthenticating = false
        presentation.authError = nil
        presentation.waitingCount = queue.count
        if panel == nil {
            let actions = ApprovalActions(
                deny: { [weak self] in self?.deny() },
                allowOnce: { [weak self] in self?.approve(session: false) },
                allowSession: { [weak self] in self?.approve(session: true) }
            )
            panel = ApprovalPanelController(presentation: presentation, actions: actions)
        }
        panel?.show()
        let seconds = max(1, min(pending.request.timeoutInterval, 600))
        timeoutTimer?.invalidate()
        timeoutTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish(.timeout) }
        }
        Announcer.announce(
            "Approval request from an agent: \(ApprovalDisplay.commandSummary(pending.request.command))"
        )
    }

    private func approve(session: Bool) {
        guard let pending = active, !presentation.isAuthenticating else { return }
        if session, !pending.request.allowSession { return }
        presentation.isAuthenticating = true
        presentation.authError = nil
        let id = pending.id
        let decision: ApprovalDecision = session ? .allowSession : .allowOnce
        let reason = "approve running \(ApprovalDisplay.commandSummary(pending.request.command)) with Relic secrets"
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.authenticator.authenticate(reason: reason)
                guard self.active?.id == id else { return }
                self.finish(decision)
            } catch {
                guard self.active?.id == id else { return }
                self.presentation.isAuthenticating = false
                let message = Self.authMessage(error)
                self.presentation.authError = message
                Announcer.announce("Authentication failed. \(message)")
            }
        }
    }

    private func deny() {
        finish(.deny)
    }

    private func finish(_ decision: ApprovalDecision) {
        guard let pending = active else { return }
        timeoutTimer?.invalidate()
        timeoutTimer = nil
        pending.responder.respond(decision)
        active = nil
        presentation.request = nil
        presentation.isAuthenticating = false
        presentation.authError = nil
        panel?.hide()
        if queue.isEmpty {
            presentation.waitingCount = 0
        } else {
            let next = queue.removeFirst()
            presentation.waitingCount = queue.count
            begin(next)
        }
    }

    private func cancelled(_ id: String) {
        if active?.id == id {
            timeoutTimer?.invalidate()
            timeoutTimer = nil
            active = nil
            presentation.request = nil
            presentation.isAuthenticating = false
            presentation.authError = nil
            panel?.hide()
            if queue.isEmpty {
                presentation.waitingCount = 0
            } else {
                let next = queue.removeFirst()
                presentation.waitingCount = queue.count
                begin(next)
            }
        } else if let index = queue.firstIndex(where: { $0.id == id }) {
            queue.remove(at: index)
            presentation.waitingCount = queue.count
        }
    }

    private static func authMessage(_ error: any Error) -> String {
        switch error as? VaultError {
        case .authenticationCancelled:
            "Authentication cancelled. Try again or deny."
        case .authenticationUnavailable:
            "Touch ID and your login password are unavailable, so this request can't be approved."
        default:
            "Touch ID or your login password wasn't accepted."
        }
    }

    private static func describe(_ error: any Error) -> String {
        if let error = error as? ApprovalSocketServer.StartError {
            switch error {
            case .unsafeDirectory(let message), .socketFailed(let message), .tokenFailed(let message):
                return message
            case .pathTooLong:
                return "The approval socket path is too long."
            }
        }
        return "Could not start the approval listener."
    }
}
