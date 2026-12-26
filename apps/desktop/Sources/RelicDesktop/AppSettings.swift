import Carbon.HIToolbox
import Foundation
import Observation
import RelicDesktopCore

enum HotKeyPreset: String, CaseIterable, Identifiable {
    case controlOptionR
    case controlOptionSpace
    case controlOptionCommandK
    case off

    var id: String { rawValue }

    var title: String {
        switch self {
        case .controlOptionR: "⌃⌥R"
        case .controlOptionSpace: "⌃⌥Space"
        case .controlOptionCommandK: "⌃⌥⌘K"
        case .off: "Off"
        }
    }

    var carbonKey: (keyCode: UInt32, modifiers: UInt32)? {
        switch self {
        case .controlOptionR: (UInt32(kVK_ANSI_R), UInt32(controlKey | optionKey))
        case .controlOptionSpace: (UInt32(kVK_Space), UInt32(controlKey | optionKey))
        case .controlOptionCommandK: (UInt32(kVK_ANSI_K), UInt32(controlKey | optionKey | cmdKey))
        case .off: nil
        }
    }
}

/// Preferences only. No credential names, values or vault metadata are persisted.
@MainActor
@Observable
final class AppSettings {
    static let autoLockChoices = [1, 5, 15, 60]

    @ObservationIgnored private let defaults: UserDefaults

    var trustedExecutable: ValidatedExecutable? {
        didSet {
            if let trustedExecutable, let data = try? JSONEncoder().encode(trustedExecutable) {
                defaults.set(data, forKey: Keys.trustedExecutable)
            } else {
                defaults.removeObject(forKey: Keys.trustedExecutable)
            }
        }
    }

    var requireAuthentication: Bool {
        didSet { defaults.set(requireAuthentication, forKey: Keys.requireAuthentication) }
    }

    var autoLockMinutes: Int {
        didSet { defaults.set(autoLockMinutes, forKey: Keys.autoLockMinutes) }
    }

    var hotKey: HotKeyPreset {
        didSet { defaults.set(hotKey.rawValue, forKey: Keys.hotKey) }
    }

    var clearClipboardAfterSave: Bool {
        didSet { defaults.set(clearClipboardAfterSave, forKey: Keys.clearClipboard) }
    }

    var vaultSort: VaultSort {
        didSet { defaults.set(vaultSort.rawValue, forKey: Keys.vaultSort) }
    }

    init(defaults: UserDefaults = UserDefaults(suiteName: "com.relic.desktop") ?? .standard) {
        self.defaults = defaults
        trustedExecutable = defaults.data(forKey: Keys.trustedExecutable)
            .flatMap { try? JSONDecoder().decode(ValidatedExecutable.self, from: $0) }
        requireAuthentication = defaults.object(forKey: Keys.requireAuthentication) as? Bool ?? true
        let minutes = defaults.integer(forKey: Keys.autoLockMinutes)
        autoLockMinutes = Self.autoLockChoices.contains(minutes) ? minutes : 5
        hotKey = defaults.string(forKey: Keys.hotKey).flatMap(HotKeyPreset.init(rawValue:)) ?? .controlOptionR
        clearClipboardAfterSave = defaults.bool(forKey: Keys.clearClipboard)
        vaultSort = defaults.string(forKey: Keys.vaultSort).flatMap(VaultSort.init(rawValue:)) ?? .name
    }

    private enum Keys {
        static let trustedExecutable = "trustedExecutable"
        static let requireAuthentication = "requireAuthentication"
        static let autoLockMinutes = "autoLockMinutes"
        static let hotKey = "hotKey"
        static let clearClipboard = "clearClipboardAfterSave"
        static let vaultSort = "vaultSort"
    }
}
