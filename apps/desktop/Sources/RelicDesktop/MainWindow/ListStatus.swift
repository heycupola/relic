import RelicDesktopCore

/// What the status line under a project's lists says: the first thing that is not normal, and in
/// its tooltip every one that applies. It is the only place that says why a project is read-only.
struct ListStatus: Equatable {
    /// Rows of a page that the app couldn't read, such as 2 collaborators.
    struct Omitted {
        let count: Int
        let noun: String
    }

    let text: String
    let detail: String

    /// Nil when everything is normal. `content` is the environment's loaded list, when the line
    /// stands under one. `omitted` is for the page of a project's list that is in front.
    init?(project: Project, content: ProjectStore.Content? = nil, omitted: Omitted? = nil) {
        var lines: [(text: String, sentence: String)] = []
        if let reason = project.readOnlyReason { lines.append(Self.line(for: reason)) }
        if let omitted {
            let rows = Plural.count(omitted.count, omitted.noun)
            lines.append((
                "\(rows) not shown",
                "This app couldn’t read \(rows). The Relic CLI lists \(omitted.count == 1 ? "it" : "them")."
            ))
        }
        if let content, content.state == .ready {
            if content.omitted > 0 {
                lines.append((
                    "\(Plural.count(content.omitted, "secret")) not shown",
                    "Secrets with a key this app can’t show safely. The Relic CLI lists them."
                ))
            }
            if case .failed(let error) = content.rotationState {
                lines.append(("Rotation state didn’t load", "Rotation state didn’t load. \(error.brief)"))
            }
        }
        guard let first = lines.first else { return nil }
        text = first.text
        detail = lines.map { $0.sentence }.joined(separator: "\n")
    }

    private static func line(for reason: ReadOnlyReason) -> (text: String, sentence: String) {
        switch reason {
        case .archived:
            ("Archived · its secrets can’t be read",
             "This project is archived. Its secrets can’t be read or changed.")
        case .noPlan:
            ("Read-only · no active plan",
             "Your account has no active plan, so nothing here can be added or changed.")
        case .ownerHasNoPlan:
            ("Read-only · the owner has no active plan",
             "The project’s owner has no active plan, so nothing here can be added or changed.")
        case .organizationPlanEnded:
            ("Read-only · the organization’s plan has ended",
             "The organization’s plan has ended, so nothing here can be added or changed.")
        case .sharedWithYou:
            ("Read-only · shared with you",
             "This project is shared with you. You can read it, and its owner can change it.")
        case .viewer:
            ("Read-only · you’re a viewer",
             "You’re a viewer of this project. You can read it but not change it.")
        }
    }
}
