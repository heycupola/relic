import Testing
@testable import RelicDesktopCore

@Suite("Dot frames")
struct DotFramesTests {
    @Test("Dots stay inside the box", arguments: DotShape.allCases)
    func inside(shape: DotShape) {
        for frame in 0 ..< DotFrames.count {
            let seconds = (Double(frame) + 0.5) / Double(DotFrames.count) * DotFrames.duration
            let dots = DotFrames.dots(shape, after: seconds)
            #expect(!dots.isEmpty)
            for dot in dots {
                let reach = dot.diameter / 2
                #expect(min(dot.x, dot.y) - reach >= 0)
                #expect(max(dot.x, dot.y) + reach <= DotFrames.box)
            }
        }
    }

    @Test("The loop starts again when it is over", arguments: DotShape.allCases)
    func loop(shape: DotShape) {
        let later = DotFrames.duration + 0.02
        #expect(DotFrames.dots(shape, after: 0.02) == DotFrames.dots(shape, after: later))
    }
}
