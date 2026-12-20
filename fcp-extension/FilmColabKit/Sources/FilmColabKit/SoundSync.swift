import Foundation

// Tightening angles against the sound (issue #611, epic 618): the words
// two cameras heard say how far apart they started to within a frame or
// two; how loud each fiftieth of a second was says it more exactly.

/// How loud a clip is over time, kept small: one byte for each `window`
/// seconds, as text.
public struct SoundEnvelope: Codable, Equatable, Sendable {
    public let window: Double
    /// The levels as base64 bytes, each the square root of the loudness (0 to 1) times 255
    public let levels: String

    public init(window: Double, levels: String) {
        self.window = window
        self.levels = levels
    }

    /// From the loudness (RMS, 0 to 1) of each `window` seconds.
    public init(levels: [Float], window: Double) {
        var bytes = [UInt8]()
        bytes.reserveCapacity(levels.count)
        for level in levels {
            let clamped = Double(min(max(level, 0), 1))
            bytes.append(UInt8((clamped.squareRoot() * 255).rounded()))
        }
        self.window = window
        self.levels = Data(bytes).base64EncodedString()
    }

    /// The levels as they are compared: 0 to 255.
    public var values: [Float] {
        guard let data = Data(base64Encoded: levels) else { return [] }
        return data.map { Float($0) }
    }
}

/// Loudness over longer windows: every `count` levels become one (their RMS).
public func coarseLevels(_ levels: [Float], every count: Int) -> [Float] {
    guard count > 1 else { return levels }
    var coarse: [Float] = []
    var index = 0
    while index < levels.count {
        let end = min(levels.count, index + count)
        // A short tail of less than half a window is dropped, as the fine windows drop theirs
        if end - index < count, (end - index) * 2 <= count, !coarse.isEmpty { break }
        var sum: Float = 0
        for position in index..<end { sum += levels[position] * levels[position] }
        coarse.append((sum / Float(end - index)).squareRoot())
        index = end
    }
    return coarse
}

/// How many seconds after `first` started `second` did, to a fraction of a
/// window, by sliding one clip's loudness over the other's within `search`
/// seconds of a first estimate. Nil when the two do not match well enough
/// to trust: they heard different things, or too little of both overlaps.
public func tightenLag(first: SoundEnvelope, second: SoundEnvelope, near estimate: Double, search: Double = 0.5,
                       minimumOverlap: Double = 5, minimumMatch: Float = 0.6, compare: Double = 600) -> Double? {
    let window = first.window
    guard window > 0, abs(second.window - window) < 0.000001 else { return nil }
    let a = first.values, b = second.values
    guard !a.isEmpty, !b.isEmpty else { return nil }
    let centre = Int((estimate / window).rounded())
    let reach = max(1, Int((search / window).rounded()))
    let needed = max(8, Int(minimumOverlap / window))
    let most = max(needed, Int(compare / window))

    /// How alike the two are when `second` starts `shift` windows after `first`.
    func match(_ shift: Int) -> Float? {
        let from = max(0, shift)
        let to = min(a.count, b.count + shift, from + most)
        guard to - from >= needed else { return nil }
        var sumA: Float = 0, sumB: Float = 0
        for index in from..<to {
            sumA += a[index]
            sumB += b[index - shift]
        }
        let count = Float(to - from)
        let meanA = sumA / count, meanB = sumB / count
        var both: Float = 0, squareA: Float = 0, squareB: Float = 0
        for index in from..<to {
            let x = a[index] - meanA, y = b[index - shift] - meanB
            both += x * y
            squareA += x * x
            squareB += y * y
        }
        guard squareA > 0, squareB > 0 else { return nil }
        return both / (squareA * squareB).squareRoot()
    }

    var best: (shift: Int, score: Float)?
    for shift in (centre - reach)...(centre + reach) {
        guard let score = match(shift) else { continue }
        if best == nil || score > (best?.score ?? 0) { best = (shift, score) }
    }
    guard let best, best.score >= minimumMatch else { return nil }
    // The top of the curve through the best shift and its neighbours
    var fraction = 0.0
    if let before = match(best.shift - 1), let after = match(best.shift + 1) {
        let bend = Double(before - 2 * best.score + after)
        if bend < 0 { fraction = min(0.5, max(-0.5, 0.5 * Double(before - after) / bend)) }
    }
    return (Double(best.shift) + fraction) * window
}
