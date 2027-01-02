import AppKit
import Observation
import RelicDesktopCore
import SwiftUI

@MainActor
@Observable
final class ApprovalPresentation {
    var subject: ApprovalSubject?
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
        let subject: ApprovalSubject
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
        presentation.subject = nil
        presentation.isAuthenticating = false
        presentation.authError = nil
        presentation.waitingCount = 0
        panel?.hide()
        server?.stop()
        server = nil
        isRunning = false
    }

    private func enqueue(_ incoming: IncomingApproval, _ responder: ApprovalResponder) {
        let pending = Pending(id: incoming.id, subject: incoming.subject, responder: responder)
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
        presentation.subject = pending.subject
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
        let seconds = max(1, min(pending.subject.timeoutInterval, 600))
        timeoutTimer?.invalidate()
        timeoutTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish(.timeout) }
        }
        switch pending.subject {
        case .run(let request):
            Announcer.announce(
                "Approval request from an agent: \(ApprovalDisplay.commandSummary(request.command))"
            )
        case .pass(let pass):
            Announcer.announce(
                "An agent asks for a job pass: \(pass.runs) runs in \(ApprovalDisplay.minutesText(pass.minutes))"
            )
        }
    }

    private func approve(session: Bool) {
        guard let pending = active, !presentation.isAuthenticating else { return }
        let reason: String
        switch pending.subject {
        case .run(let request):
            if session, !request.allowSession { return }
            reason = "approve running \(ApprovalDisplay.commandSummary(request.command)) with Relic secrets"
        case .pass(let pass):
            if session { return }
            reason = "approve \(pass.runs) agent runs with Relic secrets in \(ApprovalDisplay.minutesText(pass.minutes))"
        }
        presentation.isAuthenticating = true
        presentation.authError = nil
        let id = pending.id
        let decision: ApprovalDecision = session ? .allowSession : .allowOnce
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
        presentation.subject = nil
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
            presentation.subject = nil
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
