/// What the system's prompt says after "Relic Desktop is trying to". Built here and not in a view, so
/// that every run of these actions says what it does.
enum AuthenticationReason {
    static func addCollaborator(_ email: String, to project: ListedName) -> String {
        "add \(shortened(CLIDocument.label(email))) to \(shortened(project.display))"
    }

    static func giveAccess(to email: String, project: ListedName) -> String {
        "give \(shortened(CLIDocument.label(email))) access to \(shortened(project.display))"
    }

    static func removeProtection(from environment: ListedName, project: ListedName) -> String {
        "remove protection from \(shortened(environment.display)) in \(shortened(project.display))"
    }

    static func overrideProtection(of environment: ListedName, project: ListedName) -> String {
        "override the protection of \(shortened(environment.display)) in \(shortened(project.display))"
    }

    static func approveAccess(of email: String, environment: String, project: String) -> String {
        "approve \(shortened(CLIDocument.label(email)))’s access to \(shortened(ListedName(environment).display))"
            + " in \(shortened(ListedName(project).display))"
    }

    static func shareEnvironment(_ environment: String, of project: String, with email: String) -> String {
        "share \(shortened(ListedName(environment).display)) in \(shortened(ListedName(project).display))"
            + " with \(shortened(CLIDocument.label(email)))"
    }

    static func refreshShare(of environment: String, of project: String, with email: String) -> String {
        "send the current values of \(shortened(ListedName(environment).display))"
            + " in \(shortened(ListedName(project).display)) to \(shortened(CLIDocument.label(email)))"
    }

    static func createServiceAccount(for project: ListedName) -> String {
        "create a service account for \(shortened(project.display))"
    }

    /// `project` is nil when the projects aren't loaded.
    static func link(_ item: String, to project: ListedName?) -> String {
        "link a field of \(shortened(item)) to \(project.map { shortened($0.display) } ?? "a project")"
    }

    static func export(_ environment: ListedName, folder: ListedName?, project: ListedName) -> String {
        let place = [environment, folder].compactMap { $0.map { shortened($0.display) } }.joined(separator: "/")
        return "export the values of \(place) in \(shortened(project.display))"
    }

    static func createRecoveryCode(replacing: Bool) -> String {
        replacing ? "replace your recovery code" : "create a recovery code"
    }

    static let removeRecoveryCode = "remove your recovery code"
    static let resetPassword = "set a new master password without the old one"

    static func approveDevice(_ name: String) -> String {
        "let \(shortened(CLIDocument.label(name))) read all your secrets"
    }

    static func show(_ field: String, of item: String) -> String { "show \(field) of \(shortened(item))" }
    static func copy(_ field: String, of item: String) -> String { "copy \(field) of \(shortened(item))" }

    /// Cut in the middle, because names often differ only at their ends.
    static func shortened(_ name: String) -> String {
        let maxLength = 64
        guard name.count > maxLength else { return name }
        return "\(name.prefix(maxLength / 2))…\(name.suffix(maxLength - maxLength / 2 - 1))"
    }
}
