import RelicDesktopCore
import SwiftUI

/// A small loop of dots for work in progress. With reduced motion, it shows the first frame.
struct DotSpinner: View {
    let shape: DotShape
    var size: CGFloat = 16
    /// What VoiceOver says. Leave it out when the text beside the dots says it already.
    var label: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()

    var body: some View {
        TimelineView(.animation(
            minimumInterval: DotFrames.duration / Double(DotFrames.count),
            paused: reduceMotion
        )) { context in
            let seconds = reduceMotion ? 0 : context.date.timeIntervalSince(start)
            Canvas { canvas, area in
                let scale = area.width / DotFrames.box
                for dot in DotFrames.dots(shape, after: seconds) {
                    let diameter = dot.diameter * scale
                    let frame = CGRect(
                        x: dot.x * scale - diameter / 2,
                        y: dot.y * scale - diameter / 2,
                        width: diameter,
                        height: diameter
                    )
                    canvas.opacity = dot.opacity
                    canvas.fill(Path(ellipseIn: frame), with: .foreground)
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label == nil)
    }
}
