import Foundation
import Observation
import RelicDesktopCore

/// A change that failed after its question was answered or that had no question, or a result that
/// the person has to check. It stays over the page until it is closed.
struct Notice: Equatable {
    enum Style {
        case error
        /// The change was made, but not as the person expected.
        case warning
    }

    var style = Style.error
    /// What did not happen.
    let title: String
    let message: String
    /// For "Open Dashboard", when the reason was about the plan.
    var link: URL?
}

extension Notice {
    /// For a change whose answer never came. The lists are loaded again by the time it shows.
    static let outcomeUnknown = Notice(title: "Check whether it worked", message: VaultError.outcomeUnknown.message)
    /// No page lists the shares, so this says where they are.
    static let shareUnknown = Notice(
        title: "Check whether it worked",
        message: "The Relic CLI didn’t confirm the share, so it may have been made. Look at Environment Shares… in the account menu before you try again."
    )

    /// A failed change with the reason in the CLI's words, or in the app's own when it knows the case.
    init(title: String, error: VaultError, message: String? = nil) {
        if error == .outcomeUnknown {
            self = .outcomeUnknown
        } else {
            self.init(title: title, message: message ?? error.brief, link: error.dashboardLink)
        }
    }
}

/// What the window says about an action that nothing else on screen shows: the toast for a
/// result, the notice for a failure. Both are over the detail column, so nothing under them moves.
/// A full-window state has no detail column. There a failure stands in the line that the stack
/// keeps free under its controls.
@MainActor
@Observable
final class WindowFeedback {
    @ObservationIgnored private var toastTask: Task<Void, Never>?

    private(set) var toast: String?
    private(set) var notice: Notice?
    /// Why a step of the CLI's session failed, for the line under the full-window stack's controls.
    /// It is kept here and not in a view, because the controls that asked can be gone when the
    /// answer comes: a CLI that refuses a step loses the form for it.
    private(set) var stackFailure: String?

    /// A second toast replaces the text and starts the time again.
    func showToast(_ message: String) {
        toast = message
        Announcer.announce(message)
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2.5))
            guard !Task.isCancelled else { return }
            self?.toast = nil
        }
    }

    func show(_ notice: Notice) {
        self.notice = notice
        Announcer.announce("\(notice.title). \(notice.message)")
    }

    func closeNotice() {
        notice = nil
    }

    func showStackFailure(_ sentence: String) {
        stackFailure = sentence
        Announcer.announce(sentence)
    }

    func closeStackFailure() {
        stackFailure = nil
    }

    /// The stack's line is not closed here. `AppEnvironment` closes it inside the lock, because a
    /// step can end the session and fail in the same turn, and this runs a turn later.
    func reset() {
        toastTask?.cancel()
        toastTask = nil
        toast = nil
        notice = nil
    }
}
