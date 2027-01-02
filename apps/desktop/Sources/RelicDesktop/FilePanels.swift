import AppKit
import RelicDesktopCore

/// The system's open and save panels, as sheets of the main window. All that is taken from a panel here is a
/// path. The CLI opens the files of Import and Export, and the app only the one for a file item and the one that
/// a recovery code is saved to.
@MainActor
final class FilePanels {
    /// The main window. Nil until it exists.
    var window: @MainActor () -> NSWindow? = { nil }

    private var openPanel: NSSavePanel?
    /// The sheet that the print panel is over. The system owns the panel itself.
    private weak var printingSheet: NSWindow?

    /// One file to import, or for a file item: `overSheet` opens the panel over the form that is a sheet of the
    /// window already. `then` gets the path, or nil after "Cancel". False when no panel can open, and `then`
    /// isn't called then.
    @discardableResult
    func chooseFile(overSheet: Bool = false, then: @escaping @MainActor (String?) -> Void) -> Bool {
        guard openPanel == nil, let window = overSheet ? window()?.attachedSheet : window() else { return false }
        let panel = NSOpenPanel()
        panel.prompt = "Choose"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        // The name of a .env file starts with a dot, which hides it.
        panel.showsHiddenFiles = true
        present(panel, over: window) { then($0?.path) }
        return true
    }

    /// A file to export to. The panel itself asks before a file is replaced. `name` is the suggested name for
    /// a format. `then` gets the path and the format, or nil after "Cancel".
    func chooseTarget(message: String, name: (ExportFormat) -> String,
                      then: @escaping @MainActor ((path: String, format: ExportFormat)?) -> Void) -> Bool {
        guard openPanel == nil, let window = window() else { return false }
        let panel = NSSavePanel()
        let picker = FormatPicker(panel: panel)
        panel.message = message
        panel.prompt = "Export"
        panel.nameFieldStringValue = name(picker.format)
        panel.canCreateDirectories = true
        // The CLI writes a new file, so a tag would be lost.
        panel.showsTagField = false
        panel.accessoryView = picker.view
        // The control holds its target weakly, and this closure keeps it until the panel is closed.
        present(panel, over: window) { url in
            then(url.map { ($0.path, picker.format) })
        }
        return true
    }

    /// A file for the recovery code, over the sheet that shows it. The panel asks before a file is replaced.
    @discardableResult
    func chooseTextTarget(name: String, message: String, then: @escaping @MainActor (String?) -> Void) -> Bool {
        guard openPanel == nil, let sheet = window()?.attachedSheet, sheet.attachedSheet == nil else { return false }
        let panel = NSSavePanel()
        panel.message = message
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        // The app writes a new file, so a tag would be lost.
        panel.showsTagField = false
        present(panel, over: sheet) { then($0?.path) }
        return true
    }

    /// The system's print panel over the open sheet. `title` is the job's name, which printers and queues show.
    func printText(_ text: String, title: String) {
        guard openPanel == nil, let sheet = window()?.attachedSheet, sheet.attachedSheet == nil else { return }
        let info = NSPrintInfo()
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        let width = info.paperSize.width - info.leftMargin - info.rightMargin
        let page = NSTextView(frame: NSRect(x: 0, y: 0, width: width, height: 400))
        page.string = text
        // Black on white, also while the app is dark.
        page.appearance = NSAppearance(named: .aqua)
        page.drawsBackground = false
        page.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        page.textColor = .black
        let operation = NSPrintOperation(view: page, printInfo: info)
        operation.jobTitle = title
        printingSheet = sheet
        operation.runModal(for: sheet, delegate: nil, didRun: nil, contextInfo: nil)
    }

    /// For a lock: a panel names an environment or shows a code, and what it was opened for is over. It ends as
    /// after "Cancel".
    func close() {
        openPanel?.cancel(nil)
        if let sheet = printingSheet, let panel = sheet.attachedSheet {
            sheet.endSheet(panel, returnCode: .cancel)
        }
        printingSheet = nil
    }

    private func present(_ panel: NSSavePanel, over window: NSWindow, then: @escaping @MainActor (URL?) -> Void) {
        openPanel = panel
        panel.beginSheetModal(for: window) { [weak self] response in
            // AppKit calls this on the main thread.
            MainActor.assumeIsolated {
                let url = response == .OK ? panel.url : nil
                // The panel is still on the window here, and the next sheet would have to wait behind it.
                panel.orderOut(nil)
                self?.openPanel = nil
                Task { @MainActor in then(url) }
            }
        }
    }
}

/// "Format" under the save panel's file list. It changes the extension of the name that is typed.
@MainActor
private final class FormatPicker: NSObject {
    let view: NSView
    private let popUp: NSPopUpButton
    private weak var panel: NSSavePanel?

    var format: ExportFormat { ExportFormat.allCases[max(0, popUp.indexOfSelectedItem)] }

    init(panel: NSSavePanel) {
        self.panel = panel
        let popUp = NSPopUpButton(frame: .zero, pullsDown: false)
        self.popUp = popUp
        let row = NSStackView(views: [NSTextField(labelWithString: "Format:"), popUp])
        row.edgeInsets = NSEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)
        view = row
        super.init()
        for format in ExportFormat.allCases { popUp.addItem(withTitle: format.title) }
        popUp.target = self
        popUp.action = #selector(formatDidChange(_:))
        popUp.setAccessibilityLabel("Format")
        row.frame = NSRect(origin: .zero, size: row.fittingSize)
    }

    @objc private func formatDidChange(_ sender: Any?) {
        guard let panel else { return }
        panel.nameFieldStringValue = format.renaming(panel.nameFieldStringValue)
    }
}

private extension ExportFormat {
    var title: String {
        switch self {
        case .dotenv: ".env"
        case .json: "JSON"
        }
    }
}
