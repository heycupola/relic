import Foundation
import Observation
import Sparkle

/// Owns Sparkle's updater for the app's lifetime and exposes its state to Settings.
@MainActor
@Observable
final class UpdateController {
    let isAvailable: Bool
    private(set) var canCheckForUpdates = false

    var automaticallyChecksForUpdates: Bool {
        didSet {
            guard isAvailable, started, automaticallyChecksForUpdates != controller.updater.automaticallyChecksForUpdates else { return }
            controller.updater.automaticallyChecksForUpdates = automaticallyChecksForUpdates
        }
    }

    @ObservationIgnored private let controller: SPUStandardUpdaterController
    @ObservationIgnored private var observation: NSKeyValueObservation?
    @ObservationIgnored private var started = false

    init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let feed = info["SUFeedURL"] as? String ?? ""
        let publicKey = info["SUPublicEDKey"] as? String ?? ""
        // Unbundled development builds have no feed or key; preview builds leave the feed empty.
        let configured = feed.hasPrefix("https://")
            && publicKey.count >= 40
            && !publicKey.contains("PLACEHOLDER")
            && !publicKey.contains("REPLACE")
        isAvailable = configured
        controller = SPUStandardUpdaterController(startingUpdater: false, updaterDelegate: nil, userDriverDelegate: nil)
        automaticallyChecksForUpdates = configured && controller.updater.automaticallyChecksForUpdates
        if configured {
            observation = controller.updater.observe(\.canCheckForUpdates, options: [.initial, .new]) { [weak self] updater, _ in
                Task { @MainActor in
                    self?.canCheckForUpdates = updater.canCheckForUpdates
                }
            }
        }
    }

    var versionText: String {
        let short = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        switch (short, build) {
        case let (short?, build?): return "\(short) (\(build))"
        case let (short?, nil): return short
        default: return "Development build"
        }
    }

    /// Starts Sparkle only after launch and only when the bundle has a real feed and key.
    func start() {
        guard isAvailable, !started else { return }
        started = true
        controller.startUpdater()
        automaticallyChecksForUpdates = controller.updater.automaticallyChecksForUpdates
        canCheckForUpdates = controller.updater.canCheckForUpdates
    }

    func checkForUpdates() {
        guard isAvailable, started else { return }
        controller.checkForUpdates(nil)
    }
}
