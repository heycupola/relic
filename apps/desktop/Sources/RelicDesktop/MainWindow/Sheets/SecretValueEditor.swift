import AppKit
import Carbon.HIToolbox
import CoreText
import Observation
import RelicDesktopCore
import SwiftUI

/// What is typed into the value editor. The text itself is only in the storage that the editor
/// shows. It is here and not in the view, because a form can take a row that is scrolled away off
/// the screen and make it again. This says how long the text is and hands it out once, as a
/// `SecretValue`, for the call that saves it. Nothing of it is logged, saved or kept after `wipe()`.
@MainActor
@Observable
final class SecretDraft {
    /// In UTF-16 units, which is what the CLI's limit counts.
    fileprivate(set) var length = 0
    @ObservationIgnored fileprivate let storage = NSTextStorage()
    @ObservationIgnored fileprivate weak var textView: SecretTextView?
    /// The clipboard's change count after the last paste into the editor.
    @ObservationIgnored fileprivate var pasteChangeCount: Int?
    /// True once an editor was made for this draft. One that is made again, for a row that was
    /// scrolled away, doesn't take the keyboard a second time.
    @ObservationIgnored fileprivate var hasOpened = false

    var isEmpty: Bool { length == 0 }

    /// True while the keys go to this editor, where Return adds a line.
    var hasKeyboard: Bool {
        guard let textView else { return false }
        return textView.window?.firstResponder === textView
    }

    /// The draft as it is now. Make it late, for the call that saves it.
    func value() -> SecretValue {
        SecretValue(storage.string)
    }

    /// Puts a text in the place of the draft, as after a paste. `SecretValue` overwrites its bytes.
    func replace(with value: SecretValue) {
        setText(value.reveal())
    }

    /// Empties the editor. For a save, a cancel, a lock and when the form is left.
    func wipe() {
        setText("")
    }

    private func setText(_ text: String) {
        storage.replaceCharacters(in: NSRange(location: 0, length: storage.length), with: text)
        storage.setAttributes(SecretTextView.draftAttributes, range: NSRange(location: 0, length: storage.length))
        textView?.textWasReplaced()
        length = storage.length
        // What is saved is no longer what was pasted.
        pasteChangeCount = nil
    }

    /// For "Clear the clipboard after saving a pasted value". Whether the clipboard still holds
    /// what was pasted here is known from its change count, so nothing is read from it.
    func clearPastedClipboard() {
        if let pasteChangeCount { Pasteboard.clear(ifUnchangedSince: pasteChangeCount) }
    }
}

/// The field for a secret's new value: several lines, with a bullet in the place of every
/// character until the eye beside it is pressed. `SecretTextView` says what hiding means beyond
/// the bullets.
struct SecretValueEditor: View {
    /// From the box's top edge to its first line. What stands beside the editor uses it to stand
    /// on that line.
    static let firstLineInset: CGFloat = 6
    /// Five lines.
    static let height: CGFloat = 88

    let draft: SecretDraft
    let hidesText: Bool
    /// What VoiceOver calls the editor.
    var label = "Value"
    /// What the empty editor says, such as "New value".
    var prompt: String?
    /// True for the editor that has the keyboard when its sheet opens.
    var takesFocus = false

    @State private var isFocused = false
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        SecretTextArea(
            draft: draft, hidesText: hidesText, label: label, prompt: prompt, takesFocus: takesFocus
        ) { isFocused = $0 }
            .frame(maxWidth: .infinity)
            .frame(height: Self.height)
            .overlay(alignment: .topLeading) { promptText }
            .background(fill)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1))
            .overlay {
                if isFocused {
                    focusRing
                }
            }
            .opacity(isEnabled ? 1 : 0.5)
    }

    private var fill: Color {
        colorScheme == .dark ? Color.white.opacity(0.08) : Color(nsColor: .textBackgroundColor)
    }

    @ViewBuilder
    private var promptText: some View {
        if let prompt, draft.isEmpty {
            Text(prompt)
                .font(RelicTheme.metaFont)
                .foregroundStyle(Color(nsColor: .placeholderTextColor))
                .padding(.leading, 9)
                .padding(.top, Self.firstLineInset)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// In the system's colour and outside the box, where the system draws the ring of a field.
    /// The text view inside a borderless scroll view gets none of its own.
    private var focusRing: some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous)
            .stroke(Color(nsColor: .keyboardFocusIndicatorColor), lineWidth: 3)
            .padding(-1.5)
            .allowsHitTesting(false)
    }
}

private struct SecretTextArea: NSViewRepresentable {
    let draft: SecretDraft
    let hidesText: Bool
    let label: String
    let prompt: String?
    let takesFocus: Bool
    let onFocusChange: @MainActor (Bool) -> Void

    /// A text system that is put together by hand needs an owner for its storage that is not
    /// one of its own parts. SwiftUI keeps the coordinator for as long as the view, and the draft
    /// keeps the storage when the view goes first.
    func makeCoordinator() -> NSTextStorage {
        draft.storage
    }

    func makeNSView(context: Context) -> NSScrollView {
        let textView = SecretTextView.make(on: context.coordinator)
        textView.onLengthChange = { [weak draft] length in draft?.length = length }
        textView.onPaste = { [weak draft] in draft?.pasteChangeCount = Pasteboard.changeCount }
        textView.opensWithKeyboard = takesFocus && !draft.hasOpened
        draft.hasOpened = true
        textView.setAccessibilityLabel(label)
        textView.setAccessibilityPlaceholderValue(prompt)
        draft.textView = textView

        let scrollView = NSScrollView(frame: textView.frame)
        scrollView.drawsBackground = false
        scrollView.borderType = .noBorder
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.documentView = textView
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        guard let textView = scrollView.documentView as? SecretTextView else { return }
        textView.onFocusChange = onFocusChange
        textView.hidesText = hidesText
        textView.isEditable = context.environment.isEnabled
    }

    static func dismantleNSView(_ scrollView: NSScrollView, coordinator: NSTextStorage) {
        (scrollView.documentView as? SecretTextView)?.discard()
    }
}

/// The text view of the value editor. While it hides the draft it draws a bullet in the place of
/// every character and behaves as a secure field does: nothing can be copied, cut, dragged,
/// looked up or spoken out of it, VoiceOver gets bullets, and secure keyboard entry is on while
/// it has the keyboard. Hidden or shown, it has no spelling, completion, substitutions, data
/// detection, Writing Tools, services or undo, so nothing but its own storage ever holds the draft.
private final class SecretTextView: NSTextView {
    var hidesText = true {
        didSet {
            if hidesText != oldValue { hidingDidChange() }
        }
    }

    /// True until the view has asked for the keyboard, for the editor that opens with it.
    var opensWithKeyboard = false
    var onLengthChange: (@MainActor (Int) -> Void)?
    var onPaste: (@MainActor () -> Void)?
    var onFocusChange: (@MainActor (Bool) -> Void)?

    private var bullets: BulletGlyphs?
    /// The layout manager has the container, and the storage has the layout manager only while the
    /// view is on screen. The view keeps both for as long as it lives.
    private var ownLayoutManager: NSLayoutManager?
    private var keyObserver: KeyStateObserver?
    private var hasKeyboard = false
    private let secureInput = SecureInput()

    private static let font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)

    static let draftAttributes: [NSAttributedString.Key: Any] = {
        let paragraph = NSMutableParagraphStyle()
        // A value has no words to keep together.
        paragraph.lineBreakMode = .byCharWrapping
        // One height for every line, whatever font a character falls back to.
        paragraph.minimumLineHeight = 16
        paragraph.maximumLineHeight = 16
        return [.font: font, .paragraphStyle: paragraph, .foregroundColor: NSColor.textColor]
    }()

    /// Makes the view with a layout manager of its own, which is what draws the bullets.
    static func make(on storage: NSTextStorage) -> SecretTextView {
        let size = NSSize(width: 300, height: 88)
        let layoutManager = NSLayoutManager()
        let bullets = BulletGlyphs(font: font)
        layoutManager.delegate = bullets
        // A pasted value can be long, and only its first lines are on screen.
        layoutManager.allowsNonContiguousLayout = true
        storage.addLayoutManager(layoutManager)
        let container = NSTextContainer(size: NSSize(width: size.width, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layoutManager.addTextContainer(container)

        let view = SecretTextView(frame: NSRect(origin: .zero, size: size), textContainer: container)
        view.bullets = bullets
        view.ownLayoutManager = layoutManager
        view.configure()
        return view
    }

    private func configure() {
        font = Self.font
        textColor = NSColor.textColor
        defaultParagraphStyle = Self.draftAttributes[.paragraphStyle] as? NSParagraphStyle
        typingAttributes = Self.draftAttributes

        drawsBackground = false
        textContainerInset = NSSize(width: 4, height: SecretValueEditor.firstLineInset)
        minSize = NSSize(width: 0, height: 0)
        maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        isVerticallyResizable = true
        isHorizontallyResizable = false
        autoresizingMask = [.width]

        isRichText = false
        importsGraphics = false
        // An undo stack would hold what was typed after the draft is wiped.
        allowsUndo = false
        usesFontPanel = false
        usesFindBar = false
        usesFindPanel = false
        isIncrementalSearchingEnabled = false
        isContinuousSpellCheckingEnabled = false
        isGrammarCheckingEnabled = false
        isAutomaticSpellingCorrectionEnabled = false
        isAutomaticQuoteSubstitutionEnabled = false
        isAutomaticDashSubstitutionEnabled = false
        isAutomaticTextReplacementEnabled = false
        isAutomaticDataDetectionEnabled = false
        isAutomaticLinkDetectionEnabled = false
        isAutomaticTextCompletionEnabled = false
        smartInsertDeleteEnabled = false
        enabledTextCheckingTypes = 0
        inlinePredictionType = .no
        if #available(macOS 15.0, *) {
            writingToolsBehavior = NSWritingToolsBehavior.none
            mathExpressionCompletionType = .no
        }
    }

    // MARK: The draft

    /// For a text that didn't come from the keyboard or the clipboard.
    func textWasReplaced() {
        typingAttributes = Self.draftAttributes
        setSelectedRange(NSRange(location: 0, length: 0))
        scrollRangeToVisible(NSRange(location: 0, length: 0))
        NSAccessibility.post(element: self, notification: .valueChanged)
    }

    /// For when the editor leaves the screen: secure keyboard entry is off whatever state the focus
    /// was left in, and the draft's storage has no part of this view. The form wipes the draft.
    func discard() {
        hasKeyboard = false
        updateSecureInput()
        if let ownLayoutManager { ownLayoutManager.textStorage?.removeLayoutManager(ownLayoutManager) }
    }

    override func didChangeText() {
        super.didChangeText()
        onLengthChange?(textStorage?.length ?? 0)
    }

    private func hidingDidChange() {
        bullets?.isOn = hidesText
        if let layoutManager, let textStorage {
            let all = NSRange(location: 0, length: textStorage.length)
            layoutManager.invalidateGlyphs(forCharacterRange: all, changeInLength: 0, actualCharacterRange: nil)
            layoutManager.invalidateLayout(forCharacterRange: all, actualCharacterRange: nil)
        }
        needsDisplay = true
        updateSecureInput()
        NSAccessibility.post(element: self, notification: .valueChanged)
    }

    // MARK: Focus and secure keyboard entry

    override var isEditable: Bool {
        didSet { updateSecureInput() }
    }

    override func becomeFirstResponder() -> Bool {
        let accepted = super.becomeFirstResponder()
        if accepted { focusDidChange(to: true) }
        return accepted
    }

    override func resignFirstResponder() -> Bool {
        let accepted = super.resignFirstResponder()
        if accepted { focusDidChange(to: false) }
        return accepted
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        keyObserver = window.map { window in
            KeyStateObserver(
                of: window, names: [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification]
            ) { [weak self] in
                self?.updateSecureInput()
            }
        }
        updateSecureInput()
        takeFocusIfWanted()
    }

    private func focusDidChange(to hasKeyboard: Bool) {
        self.hasKeyboard = hasKeyboard
        updateSecureInput()
        let report = onFocusChange
        // The window can move the focus while SwiftUI is in the middle of an update.
        Task { @MainActor in report?(hasKeyboard) }
    }

    private func takeFocusIfWanted() {
        guard opensWithKeyboard, window != nil else { return }
        opensWithKeyboard = false
        // The sheet chooses its first responder while it opens. This comes after that.
        Task { @MainActor [weak self] in
            guard let self, let window = self.window else { return }
            window.makeFirstResponder(self)
        }
    }

    /// On while the draft is hidden and the keys go to this view, and off in every other case:
    /// the focus left, the eye shows the draft, the save runs, another window or app is in front,
    /// the sheet closed.
    private func updateSecureInput() {
        secureInput.set(hidesText && hasKeyboard && isEditable && window?.isKeyWindow == true)
    }

    // MARK: Keys

    /// Tab leaves the editor as it leaves a field. ⌥Tab types a tab.
    override func insertTab(_ sender: Any?) {
        window?.selectNextKeyView(self)
    }

    override func insertBacktab(_ sender: Any?) {
        window?.selectPreviousKeyView(self)
    }

    /// F5 and ⌥Esc would offer words that begin like the one that was typed.
    override func complete(_ sender: Any?) {}

    // MARK: Ways out of a hidden draft

    override func copy(_ sender: Any?) {
        if !hidesText { super.copy(sender) }
    }

    override func cut(_ sender: Any?) {
        if !hidesText { super.cut(sender) }
    }

    /// The clipboard, a drag and a service all take the selection through here.
    override func writeSelection(to pboard: NSPasteboard, types: [NSPasteboard.PasteboardType]) -> Bool {
        hidesText ? false : super.writeSelection(to: pboard, types: types)
    }

    override func dragSelection(with event: NSEvent, offset mouseOffset: NSSize, slideBack: Bool) -> Bool {
        hidesText ? false : super.dragSelection(with: event, offset: mouseOffset, slideBack: slideBack)
    }

    override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        takesOut(item.action) ? false : super.validateUserInterfaceItem(item)
    }

    override func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        takesOut(menuItem.action) ? false : super.validateMenuItem(menuItem)
    }

    private func takesOut(_ action: Selector?) -> Bool {
        hidesText && (action == #selector(NSText.copy(_:)) || action == #selector(NSText.cut(_:)))
    }

    /// "Look Up" and input methods read the text around the caret through this.
    override func attributedSubstring(forProposedRange range: NSRange, actualRange: NSRangePointer?) -> NSAttributedString? {
        hidesText ? nil : super.attributedSubstring(forProposedRange: range, actualRange: actualRange)
    }

    override func quickLook(with event: NSEvent) {
        if !hidesText { super.quickLook(with: event) }
    }

    override func startSpeaking(_ sender: Any?) {
        if !hidesText { super.startSpeaking(sender) }
    }

    /// No service gets the draft, hidden or shown.
    override func validRequestor(forSendType sendType: NSPasteboard.PasteboardType?,
                                 returnType: NSPasteboard.PasteboardType?) -> Any? {
        nil
    }

    /// The system's menu for a text view offers to look up, translate, search for, share and
    /// speak the selection, and to check its spelling.
    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        menu.allowsContextMenuPlugIns = false
        menu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "")
        menu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "")
        menu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "")
        return menu
    }

    /// The Touch Bar of a text view suggests words.
    override func makeTouchBar() -> NSTouchBar? {
        nil
    }

    // MARK: Paste

    override func paste(_ sender: Any?) {
        super.paste(sender)
        onPaste?()
    }

    override func pasteAsPlainText(_ sender: Any?) {
        super.pasteAsPlainText(sender)
        onPaste?()
    }

    // MARK: VoiceOver

    override func accessibilitySubrole() -> NSAccessibility.Subrole? {
        hidesText ? .secureTextField : super.accessibilitySubrole()
    }

    /// A text view's value is a string, by `NSAccessibilityStaticText`.
    override func accessibilityValue() -> String? {
        hidesText ? bulletText(textStorage?.length ?? 0) : super.accessibilityValue()
    }

    override func accessibilitySelectedText() -> String? {
        hidesText ? bulletText(selectedRange().length) : super.accessibilitySelectedText()
    }

    override func accessibilityString(for range: NSRange) -> String? {
        hidesText ? bulletText(range.length) : super.accessibilityString(for: range)
    }

    override func accessibilityAttributedString(for range: NSRange) -> NSAttributedString? {
        hidesText ? NSAttributedString(string: bulletText(range.length)) : super.accessibilityAttributedString(for: range)
    }

    override func accessibilityRTF(for range: NSRange) -> Data? {
        hidesText ? nil : super.accessibilityRTF(for: range)
    }

    private func bulletText(_ count: Int) -> String {
        String(repeating: "•", count: max(0, count))
    }
}

/// Puts a bullet in the place of every glyph while it is on. The storage keeps the real text,
/// and the layout is made of the bullets, so the caret and the selection are where the bullets are.
private final class BulletGlyphs: NSObject, NSLayoutManagerDelegate {
    var isOn = true
    private let font: NSFont
    private let bullet: CGGlyph

    init(font: NSFont) {
        self.font = font
        var character: UniChar = 0x2022
        var glyph = CGGlyph(0)
        // Without the glyph, which the system font has, the editor would show the font's empty box.
        _ = CTFontGetGlyphsForCharacters(font as CTFont, &character, &glyph, 1)
        bullet = glyph
    }

    func layoutManager(
        _ layoutManager: NSLayoutManager,
        shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
        properties: UnsafePointer<NSLayoutManager.GlyphProperty>,
        characterIndexes: UnsafePointer<Int>,
        font: NSFont,
        forGlyphRange glyphRange: NSRange
    ) -> Int {
        // Zero leaves the glyphs to the layout manager.
        guard isOn else { return 0 }
        var shown = [CGGlyph](repeating: bullet, count: glyphRange.length)
        for index in 0..<glyphRange.length {
            let property = properties[index]
            // A line break stays a line break, and a glyph that takes no part in the layout stays out of it.
            if property.contains(.controlCharacter) || property.contains(.null) {
                shown[index] = glyphs[index]
            }
        }
        // In the editor's own font, also where the character fell back to another one.
        layoutManager.setGlyphs(
            shown, properties: properties, characterIndexes: characterIndexes, font: self.font, forGlyphRange: glyphRange
        )
        return glyphRange.length
    }
}

/// Secure keyboard entry. The system counts the calls, so every one that turns it on needs one
/// that turns it off: left on, it keeps other apps' text tools from working after the editor
/// is gone.
private final class SecureInput {
    private var isOn = false

    func set(_ wanted: Bool) {
        guard wanted != isOn else { return }
        isOn = wanted
        if wanted {
            _ = EnableSecureEventInput()
        } else {
            _ = DisableSecureEventInput()
        }
    }

    deinit {
        if isOn { _ = DisableSecureEventInput() }
    }
}

/// Says when a window gets or loses the keyboard, which it also does when the app is left and
/// comes back. The observers leave with this object.
private final class KeyStateObserver {
    private var tokens: [any NSObjectProtocol] = []

    init(of window: NSWindow, names: [Notification.Name], onChange: @escaping @MainActor () -> Void) {
        for name in names {
            let token = NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { _ in
                MainActor.assumeIsolated { onChange() }
            }
            tokens.append(token)
        }
    }

    deinit {
        for token in tokens {
            NotificationCenter.default.removeObserver(token)
        }
    }
}
