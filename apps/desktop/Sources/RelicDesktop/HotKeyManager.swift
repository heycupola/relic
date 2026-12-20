import Carbon.HIToolbox

/// A single system-wide shortcut via Carbon `RegisterEventHotKey`, which needs no
/// Accessibility permission and never observes other keystrokes.
@MainActor
final class HotKeyManager {
    var onPress: (() -> Void)?
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?

    @discardableResult
    func register(_ preset: HotKeyPreset) -> Bool {
        unregister()
        guard let key = preset.carbonKey else { return true }
        installHandlerIfNeeded()
        let identifier = EventHotKeyID(signature: OSType(0x524C_4943), id: 1) // "RLIC"
        let status = RegisterEventHotKey(key.keyCode, key.modifiers, identifier, GetApplicationEventTarget(), 0, &hotKeyRef)
        return status == noErr
    }

    func unregister() {
        if let hotKeyRef {
            UnregisterEventHotKey(hotKeyRef)
        }
        hotKeyRef = nil
    }

    private func installHandlerIfNeeded() {
        guard handlerRef == nil else { return }
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let context = Unmanaged.passUnretained(self).toOpaque()
        InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
            guard let userData else { return noErr }
            let manager = Unmanaged<HotKeyManager>.fromOpaque(userData).takeUnretainedValue()
            MainActor.assumeIsolated { manager.onPress?() }
            return noErr
        }, 1, &eventType, context, &handlerRef)
    }
}
