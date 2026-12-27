import RelicDesktopCore
import SwiftUI

/// The row of a project, an environment or a folder: its name, and at the trailing edge the one
/// thing that is not normal about it.
struct SidebarPlaceRow: View {
    enum Accessory: Equatable {
        case nothing
        case protected
        /// The project's environments didn't load. The text is the reason.
        case failed(String)
        /// A delete or an archive of the row runs.
        case working
    }

    let title: String
    let symbol: String
    /// "project", "environment" or "folder", for VoiceOver.
    let kind: String
    let accessory: Accessory

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(spacing: 6) {
            Label(title, systemImage: symbol)
                .lineLimit(1)
                // Violet whatever accent colour the person chose in System Settings.
                .listItemTint(.fixed(RelicTheme.glyphForeground(for: colorScheme)))
                .frame(maxWidth: .infinity, alignment: .leading)
            accessoryView
        }
        .help(title)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spokenText))
    }

    @ViewBuilder
    private var accessoryView: some View {
        switch accessory {
        case .nothing:
            EmptyView()
        case .protected:
            Image(systemName: "lock.fill")
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
                .help("Protected")
        case .failed(let reason):
            Image(systemName: "exclamationmark.triangle")
                .foregroundStyle(RelicTheme.warning(for: colorScheme))
                .help(reason)
        case .working:
            DotSpinner(shape: .bits, size: 14)
                .foregroundStyle(.secondary)
        }
    }

    private var spokenText: String {
        switch accessory {
        case .nothing: "\(title), \(kind)"
        case .protected: "\(title), \(kind), protected"
        case .failed: "\(title), \(kind), didn’t load"
        case .working: "\(title), \(kind), working"
        }
    }
}

/// Three rows in the place of the projects while they load.
struct SidebarSkeletonRows: View {
    private static let widths: [CGFloat] = [92, 118, 70]
    private static let opacities: [Double] = [1, 0.78, 0.56]

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ForEach(0 ..< Self.widths.count, id: \.self) { index in
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .fill(RelicTheme.skeleton(for: colorScheme))
                    .frame(width: 16, height: 16)
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(RelicTheme.skeleton(for: colorScheme))
                    .frame(width: Self.widths[index], height: 9)
            }
            .opacity(Self.opacities[index])
            .selectionDisabled()
            // One element stands for all three.
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(index == 0 ? "Loading projects" : "")
            .accessibilityHidden(index > 0)
        }
        .allowsHitTesting(false)
    }
}

/// The row that stands for the projects after they failed to load. It can be selected, and the
/// list column then says why and offers "Reload".
struct SidebarFailedRow: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Label("Couldn’t load", systemImage: "exclamationmark.triangle")
            .listItemTint(.fixed(RelicTheme.warning(for: colorScheme)))
    }
}

/// What the "Projects" section holds while the person has no project: the way to make one.
struct SidebarNewProjectRow: View {
    let environment: AppEnvironment

    var body: some View {
        Button {
            environment.router.present(.newProject)
        } label: {
            Label("New Project…", systemImage: "plus")
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(.secondary)
        .listItemTint(.monochrome)
        .disabled(environment.projects.isChanging)
        .selectionDisabled()
    }
}

/// The projects of an organization that the person has no key for yet. An admin of a large one can wait for
/// many, so only the first have a row.
struct SidebarWaitingRows: View {
    let projects: [WaitingProject]
    private static let maxRows = 8

    var body: some View {
        ForEach(projects.prefix(Self.maxRows)) { project in
            SidebarWaitingRow(name: project.name)
        }
        if projects.count > Self.maxRows {
            let more = (projects.count - Self.maxRows).formatted()
            Text(verbatim: "and \(more) more")
                .foregroundStyle(.secondary)
                .selectionDisabled()
                .accessibilityLabel(Text(verbatim: "and \(more) more projects waiting for access"))
                .help("Someone who manages these projects has to give you access.")
        }
    }
}

/// A project that opens nothing: only somebody else can do something about it.
private struct SidebarWaitingRow: View {
    let name: String

    var body: some View {
        HStack(spacing: 6) {
            Label(name, systemImage: "shippingbox")
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text("waiting")
                .font(.system(size: 11))
                .fixedSize()
        }
        .foregroundStyle(.secondary)
        .listItemTint(.monochrome)
        .selectionDisabled()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(name), project, waiting for access"))
        .help("Someone who manages this project has to give you access.")
    }
}

/// Projects, environments and folders that the app left out, because it can't show their names safely.
struct SidebarOmittedRow: View {
    let count: Int

    var body: some View {
        Label("\(count.formatted()) not shown", systemImage: "exclamationmark.triangle")
            .foregroundStyle(.secondary)
            .listItemTint(.monochrome)
            .selectionDisabled()
            .help("Projects, environments or folders with a name this app can’t show safely. The Relic CLI lists them.")
    }
}
