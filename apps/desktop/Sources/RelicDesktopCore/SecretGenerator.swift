import Foundation
import Security

public protocol RandomByteSource: Sendable {
    func fill(_ buffer: UnsafeMutableRawBufferPointer) throws
}

public struct RandomSourceError: Error, Equatable, Sendable {
    public let status: Int32
}

/// The operating system CSPRNG (`SecRandomCopyBytes`).
public struct SystemRandomSource: RandomByteSource {
    public init() {}

    public func fill(_ buffer: UnsafeMutableRawBufferPointer) throws {
        guard let base = buffer.baseAddress, buffer.count > 0 else { return }
        let status = SecRandomCopyBytes(kSecRandomDefault, buffer.count, base)
        guard status == errSecSuccess else { throw RandomSourceError(status: status) }
    }
}

public struct SecretGenerator: Sendable {
    public struct Options: Equatable, Sendable {
        public var length: Int
        public var lowercase: Bool
        public var uppercase: Bool
        public var digits: Bool
        public var symbols: Bool
        public var avoidAmbiguous: Bool

        public init(length: Int, lowercase: Bool = true, uppercase: Bool = true, digits: Bool = true,
                    symbols: Bool = true, avoidAmbiguous: Bool = false) {
            self.length = length
            self.lowercase = lowercase
            self.uppercase = uppercase
            self.digits = digits
            self.symbols = symbols
            self.avoidAmbiguous = avoidAmbiguous
        }

        public static let password = Options(length: 24)
        public static let token = Options(length: 40, symbols: false)

        public static func recommended(for kind: CredentialKind) -> Options {
            kind == .login || kind == .database ? .password : .token
        }

        public static let lengthRange = 8...128
    }

    public enum GeneratorError: Error, Equatable, Sendable {
        case noCharacterClasses
        case invalidLength
        case randomSourceFailed
    }

    static let lowercaseSet = Array("abcdefghijklmnopqrstuvwxyz")
    static let uppercaseSet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    static let digitSet = Array("0123456789")
    /// Excludes quotes, backslash, backtick, `$`, `|` and spaces so values survive copy/paste into shells and dotenv files.
    static let symbolSet = Array("!#%&()*+,-./:;<=>?@[]^_{}~")
    static let ambiguous = Set("Il1O0o|`'\"")

    private let random: any RandomByteSource

    public init(random: any RandomByteSource = SystemRandomSource()) {
        self.random = random
    }

    public func generate(_ options: Options) throws(GeneratorError) -> String {
        guard Options.lengthRange.contains(options.length) else { throw .invalidLength }
        let classes = Self.classes(for: options)
        guard !classes.isEmpty else { throw .noCharacterClasses }
        guard options.length >= classes.count else { throw .invalidLength }

        let alphabet = classes.flatMap { $0 }
        for _ in 0..<64 {
            let candidate = try draw(count: options.length, from: alphabet)
            if classes.allSatisfy({ set in candidate.contains(where: set.contains) }) {
                return String(candidate)
            }
        }
        throw .randomSourceFailed
    }

    static func classes(for options: Options) -> [[Character]] {
        var classes: [[Character]] = []
        if options.lowercase { classes.append(lowercaseSet) }
        if options.uppercase { classes.append(uppercaseSet) }
        if options.digits { classes.append(digitSet) }
        if options.symbols { classes.append(symbolSet) }
        if options.avoidAmbiguous {
            classes = classes.map { $0.filter { !ambiguous.contains($0) } }
        }
        return classes.filter { !$0.isEmpty }
    }

    /// Unbiased selection by rejection sampling: bytes at or above the largest multiple of
    /// the alphabet size are discarded instead of being reduced with a biased modulo.
    private func draw(count: Int, from alphabet: [Character]) throws(GeneratorError) -> [Character] {
        precondition(!alphabet.isEmpty && alphabet.count <= 256)
        let n = alphabet.count
        let limit = 256 - (256 % n)
        var output: [Character] = []
        output.reserveCapacity(count)
        var buffer = [UInt8](repeating: 0, count: max(count * 2, 32))
        defer { Self.wipe(&buffer) }
        var rounds = 0
        while output.count < count {
            rounds += 1
            guard rounds <= 1024 else { throw .randomSourceFailed }
            do {
                try buffer.withUnsafeMutableBytes { try random.fill($0) }
            } catch {
                throw .randomSourceFailed
            }
            for byte in buffer where Int(byte) < limit {
                output.append(alphabet[Int(byte) % n])
                if output.count == count { break }
            }
        }
        return output
    }

    private static func wipe(_ buffer: inout [UInt8]) {
        buffer.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return }
            _ = memset_s(base, raw.count, 0, raw.count)
        }
    }
}
