import AppKit
import RelicDesktopCore

/// The system's open and save panels, as sheets of the main window. All that is taken from a panel here is a
/// path. The CLI opens the files of Import and Export, and the app only the one for a file item.
@MainActor
final class FilePanels {
    /// The main window. Nil until it exists.
    var window: @MainActor () -> NSWindow? = { nil }

    private var openPanel: NSSavePanel?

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

    /// For a lock: a panel names an environment, and what it was opened for is over. It ends as after "Cancel".
    func close() {
        openPanel?.cancel(nil)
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
