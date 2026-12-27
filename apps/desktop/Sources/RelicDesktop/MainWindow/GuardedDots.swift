import RelicDesktopCore

/// The dots of a button whose change asks for Touch ID or the login password first: the
/// question's own while the system asks, the command's before and after.
struct GuardedDots {
    let shape: DotShape
    let label: String

    init(_ step: GuardedStep?, command shape: DotShape, label: String) {
        if step == .authenticating {
            self.shape = .atom
            self.label = "Waiting for Touch ID"
        } else {
            self.shape = shape
            self.label = label
        }
    }
}
