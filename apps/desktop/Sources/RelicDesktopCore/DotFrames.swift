import Foundation

/// The loops of dots that show work in progress. They are the ones of the website and the Chrome
/// extension, from `packages/ui/src/lib/dot-frames.ts`. Change both together.
public enum DotShape: CaseIterable, Sendable {
    /// A 0 that scatters and lands as a 1, for plain work.
    case bits
    /// A cloud that closes into a padlock, for keys, encryption and unlocking.
    case lock
    /// Dots on two orbits, while a person or another program has to answer.
    case atom
}

/// A dot of one frame. `light` goes from 0 to 1.
public struct Dot: Equatable, Sendable {
    public let x: Double
    public let y: Double
    public let light: Double

    /// The level of light sets how large and how solid the dot is.
    private var level: Int { min(2, Int(light * 3)) }
    public var diameter: Double { [1.9, 2.3, 2.8][level] }
    public var opacity: Double { [0.3, 0.6, 1][level] }
}

public enum DotFrames {
    /// Width and height of the square that the dots are placed in.
    public static let box = 24.0
    public static let count = 60
    /// Length of one loop in seconds.
    public static let duration = 2.4

    private static let loops: [DotShape: [[Dot]]] = Dictionary(
        uniqueKeysWithValues: DotShape.allCases.map { shape in
            (shape, (0 ..< count).map { draw(shape, at: Double($0) / Double(count)) })
        }
    )

    /// The dots of a shape after some seconds. The loop starts again when it is over.
    public static func dots(_ shape: DotShape, after seconds: Double) -> [Dot] {
        guard let frames = loops[shape] else { return [] }
        let frame = Int(max(0, seconds) / duration * Double(count)) % count
        return frames[frame]
    }

    private struct Point {
        let x: Double
        let y: Double
    }

    private static let zero = points(
        [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."], pitch: 3.3
    )
    private static let one = points(
        ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."], pitch: 3.3
    )
    private static let padlock = points(
        [".###.", ".#.#.", "#####", "##.##", "##.##", "#####"], pitch: 3.6
    )

    private static func points(_ rows: [String], pitch: Double) -> [Point] {
        let left = box / 2 - Double(rows[0].count - 1) * pitch / 2
        let top = box / 2 - Double(rows.count - 1) * pitch / 2
        return rows.enumerated().flatMap { y, row in
            row.enumerated().compactMap { x, cell in
                cell == "#" ? Point(x: left + Double(x) * pitch, y: top + Double(y) * pitch) : nil
            }
        }
    }

    private static func draw(_ shape: DotShape, at time: Double) -> [Dot] {
        switch shape {
        case .bits:
            let half = (time * 2).truncatingRemainder(dividingBy: 1)
            let progress = passage(half, hold: 0.35)
            return time < 0.5
                ? morph(from: zero, to: one, progress: progress, turn: progress * 0.3)
                : morph(from: one, to: zero, progress: progress, turn: progress * 0.3)
        case .lock:
            let progress = passage(time, hold: 0.25)
            return morph(from: padlock, to: padlock, progress: progress, turn: progress * 0.6)
        case .atom:
            return orbit(0, at: time) + orbit(1, at: time) + [Dot(x: box / 2, y: box / 2, light: 1)]
        }
    }

    /// Two dots run on each orbit, opposite each other, and each one pulls a tail.
    private static func orbit(_ orbit: Int, at time: Double) -> [Dot] {
        let tilt = orbit == 0 ? Double.pi / 4 : -Double.pi / 4
        return (0 ..< 12).map { index in
            let behind = Double(index % 6) / 6
            let lap = time * 1.5 + Double(orbit) * 0.25 + Double(index / 6) * 0.5 - behind * 0.26
            let x = cos(lap * 2 * Double.pi) * 10.4
            let y = sin(lap * 2 * Double.pi) * 4.2
            return Dot(
                x: box / 2 + x * cos(tilt) - y * sin(tilt),
                y: box / 2 + x * sin(tilt) + y * cos(tilt),
                light: 1 - behind
            )
        }
    }

    /// Moves the dots from one drawing through a turning cloud into the next one.
    private static func morph(from: [Point], to: [Point], progress: Double, turn: Double) -> [Dot] {
        let count = max(from.count, to.count)
        return (0 ..< count).map { index in
            // The dots leave one after the other, so the drawing crumbles instead of jumping.
            let late = Double(index * 7 % count) * (0.35 / Double(count))
            let own = progress * 1.35 - late
            let out = ease(own * 2)
            let back = ease(own * 2 - 1)
            let start = from[index % from.count]
            let end = to[index % to.count]
            // The golden angle spreads the dots evenly over the cloud.
            let angle = Double(index) * 2.39996 + turn * 2 * Double.pi
            let radius = 3 + 7.6 * ((Double(index) + 0.5) / Double(count)).squareRoot()
            let x = start.x + (box / 2 + cos(angle) * radius - start.x) * out
            let y = start.y + (box / 2 + sin(angle) * radius - start.y) * out
            return Dot(
                x: x + (end.x - x) * back,
                y: y + (end.y - y) * back,
                light: 1 - 0.75 * (out - back)
            )
        }
    }

    /// How far the dots are between two drawings. Each drawing first stands still for a moment.
    private static func passage(_ time: Double, hold: Double) -> Double {
        max(0, (time - hold) / (1 - hold))
    }

    private static func ease(_ value: Double) -> Double {
        let t = min(1, max(0, value))
        return t * t * (3 - 2 * t)
    }
}
