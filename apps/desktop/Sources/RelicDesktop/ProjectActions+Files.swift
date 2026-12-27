import Foundation
import RelicDesktopCore

/// Import and Export. A panel of the system comes first and is gone before anything else asks: the
/// sheet with the plan, or Touch ID.
extension ProjectActions {
    /// Asks for the file. The sheet then shows what importing it would do.
    func chooseImport(into environment: ProjectEnvironment, folder: ProjectFolder? = nil) {
        guard !router.isPresenting else { return }
        let lockCount = vault.lockCount
        router.isChoosingFile = panels.chooseFile { [weak self] path in
            guard let self else { return }
            router.isChoosingFile = false
            guard let path, vault.lockCount == lockCount else { return }
            router.present(.importSecrets(path: path, in: environment.id, folder: folder?.id))
        }
    }

    /// Asks where to, and in which format. The store then asks for Touch ID or the login password.
    func chooseExport(of environment: ProjectEnvironment, folder: ProjectFolder? = nil) {
        guard !router.isPresenting else { return }
        let lockCount = vault.lockCount
        // The CLI leaves the folders of a protected environment out.
        let message = environment.isProtected == true && folder == nil
            ? "The file holds the values outside of folders in plain text, because this environment is protected. Only your account can read it."
            : "The file holds every value in plain text. Only your account can read it."
        router.isChoosingFile = panels.chooseTarget(
            message: message, name: { $0.fileName(environment: environment.name, folder: folder?.name) }
        ) { [weak self] target in
            guard let self else { return }
            router.isChoosingFile = false
            guard let target, vault.lockCount == lockCount else { return }
            Task { await self.export(environment, folder: folder, as: target.format, to: target.path) }
        }
    }

    private func export(_ environment: ProjectEnvironment, folder: ProjectFolder?, as format: ExportFormat,
                        to path: String) async {
        let id = environment.id, folderID = folder?.id
        let name = [environment.name, folder?.name].compactMap { $0?.display }.joined(separator: "/")
        let result = await run(.exporting(id)) {
            try await self.store.exportSecrets(of: id, folder: folderID, as: format, to: path)
        }
        switch result {
        case .success(let report)? where report.repeatsKeys:
            feedback.show(Notice(
                style: .warning, title: "Exported \(name)",
                message: "The file has some keys more than once, because they are in more than one folder. "
                    + "Most tools keep only the last. To keep them apart, export one folder or choose JSON."))
        case .success?:
            feedback.showToast("Exported \(name)")
        case .failure(.authenticationCancelled)?, nil:
            // The person knows what they did.
            break
        case .failure(let error)?:
            feedback.show(Notice(title: "\(name) wasn’t exported", error: error, message: ErrorText.exporting(error, name)))
        }
    }
}
