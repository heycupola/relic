import RelicDesktopCore
import SwiftUI

/// The "Every member" pop-up: what every member of an organization may do in one of its projects.
struct EveryMemberPicker: View {
    @Binding var selection: OrganizationAccess

    var body: some View {
        Picker("Every member", selection: $selection) {
            ForEach(OrganizationAccess.allCases, id: \.self) { access in
                Text(access.title).tag(access)
            }
        }
    }
}

extension OrganizationAccess {
    var title: String {
        switch self {
        case .none: "No access"
        case .viewer: "Can view"
        case .editor: "Can edit"
        }
    }
}
