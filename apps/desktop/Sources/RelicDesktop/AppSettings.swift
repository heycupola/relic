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

/// Preferences only. No credential names, values or vault metadata are persisted: what the window
/// remembers about projects is their IDs.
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

    var secretSort: SecretSortOrder {
        didSet { defaults.set(secretSort.rawValue, forKey: Keys.secretSort) }
    }

    /// The selected place in its saved form, after the rows above it. Empty until one is saved.
    var placeTrail: [String] {
        didSet { defaults.set(placeTrail, forKey: Keys.placeTrail) }
    }

    /// The sidebar's open projects and environments. Nil until the person opens or closes one.
    var openRows: Set<String>? {
        didSet {
            if let openRows {
                defaults.set(openRows.sorted(), forKey: Keys.openRows)
            } else {
                defaults.removeObject(forKey: Keys.openRows)
            }
        }
    }

    /// The sidebar's sections that the person opened or closed, by the section's key.
    var sectionExpansion: [String: Bool] {
        didSet { defaults.set(sectionExpansion, forKey: Keys.sectionExpansion) }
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
        secretSort = defaults.string(forKey: Keys.secretSort).flatMap(SecretSortOrder.init(rawValue:)) ?? .name
        placeTrail = defaults.stringArray(forKey: Keys.placeTrail) ?? []
        openRows = defaults.stringArray(forKey: Keys.openRows).map { Set($0) }
        sectionExpansion = defaults.dictionary(forKey: Keys.sectionExpansion) as? [String: Bool] ?? [:]
    }

    private enum Keys {
        static let trustedExecutable = "trustedExecutable"
        static let requireAuthentication = "requireAuthentication"
        static let autoLockMinutes = "autoLockMinutes"
        static let hotKey = "hotKey"
        static let clearClipboard = "clearClipboardAfterSave"
        static let vaultSort = "vaultSort"
        static let secretSort = "secretSort"
        static let placeTrail = "placeTrail"
        static let openRows = "openRows"
        static let sectionExpansion = "sectionExpansion"
    }
}
