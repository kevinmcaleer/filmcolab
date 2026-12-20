import Foundation

// A spoken slate (issue #617, epic 618): a clip that opens with "scene
// three, shot two, take one" says exactly where it belongs, so it is filed
// there ahead of its other words.

/// What a clip's opening words say it is.
public struct SpokenSlate: Equatable, Sendable {
    /// Counted from 1, as the Shoot page numbers them
    public let scene: Int
    public let shot: Int?
    public let take: Int?
    /// Where the slate is said, to leave out of the edit
    public let span: TimeSpan

    public init(scene: Int, shot: Int? = nil, take: Int? = nil, span: TimeSpan) {
        self.scene = scene
        self.shot = shot
        self.take = take
        self.span = span
    }

    public var code: ShotCode { ShotCode(scene: scene, shot: shot) }

    /// "Scene 3, shot 2, take 1"
    public var text: String {
        var parts = ["Scene \(scene)"]
        if let shot { parts.append("shot \(shot)") }
        if let take { parts.append("take \(take)") }
        return parts.joined(separator: ", ")
    }
}

private let slateUnits: [String: Int] = [
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
    "eighteen": 18, "nineteen": 19,
]
private let slateTens: [String: Int] = [
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
]
/// What a number can be heard as, only trusted straight after "take"
private let slateSoundAlikes: [String: Int] = ["won": 1, "to": 2, "too": 2, "for": 4, "ate": 8]
/// Words that can sit between the parts of a slate
private let slateFillers: Set<String> = ["and", "a", "the", "number", "of", "is", "this", "um", "uh"]

/// A slate's words as they are compared: lower case, with only letters,
/// digits and the point inside a number kept.
func slateTokens(_ text: String) -> [String] {
    var tokens: [String] = []
    for piece in text.lowercased().split(whereSeparator: { $0.isWhitespace || $0 == "-" || $0 == "," }) {
        var cleaned = ""
        for character in piece where character.isLetter || character.isNumber || character == "." {
            cleaned.append(character)
        }
        while cleaned.hasSuffix(".") { cleaned.removeLast() }
        while cleaned.hasPrefix(".") { cleaned.removeFirst() }
        if !cleaned.isEmpty { tokens.append(cleaned) }
    }
    return tokens
}

/// Reads the slate in a clip's first words. It starts with "scene" and a
/// number, or "shot" and a number with a point ("shot two point one"), said
/// within the first `within` seconds; a shot and a take can follow. Number
/// words and digits both work.
public func spokenSlate(in transcript: Transcript, within seconds: Double = 15) -> SpokenSlate? {
    // One token per heard word part, each with the word's times
    var tokens: [(text: String, start: Double, end: Double)] = []
    for word in transcript.words where word.start <= seconds + 10 {
        for token in slateTokens(word.text) { tokens.append((token, word.start, word.end)) }
    }
    var index = 0

    /// A whole number at `at`: digits, or one or two number words.
    func number(at position: Int, soundAlikes: Bool = false) -> (value: Int, next: Int)? {
        guard position < tokens.count else { return nil }
        let token = tokens[position].text
        if let value = Int(token), value > 0, value < 1000 { return (value, position + 1) }
        if let tens = slateTens[token] {
            if position + 1 < tokens.count, let unit = slateUnits[tokens[position + 1].text], unit < 10 {
                return (tens + unit, position + 2)
            }
            return (tens, position + 1)
        }
        if let unit = slateUnits[token] { return (unit, position + 1) }
        if soundAlikes, let value = slateSoundAlikes[token] { return (value, position + 1) }
        return nil
    }

    /// "2.1", or "two point one": a scene and its shot.
    func pointed(at position: Int) -> (scene: Int, shot: Int, next: Int)? {
        guard position < tokens.count else { return nil }
        let parts = tokens[position].text.split(separator: ".")
        if parts.count == 2, let scene = Int(parts[0]), let shot = Int(parts[1]), scene > 0, shot > 0 {
            return (scene, shot, position + 1)
        }
        guard let first = number(at: position), first.next < tokens.count,
              tokens[first.next].text == "point" || tokens[first.next].text == "dot",
              let second = number(at: first.next + 1) else { return nil }
        return (first.value, second.value, second.next)
    }

    func skipFillers(from position: Int) -> Int {
        var next = position
        while next < tokens.count, slateFillers.contains(tokens[next].text) { next += 1 }
        return next
    }

    while index < tokens.count, tokens[index].start <= seconds {
        let opening = index
        var scene: Int?
        var shot: Int?
        var next = index
        if tokens[index].text == "scene" {
            let after = skipFillers(from: index + 1)
            if let both = pointed(at: after) {
                scene = both.scene
                shot = both.shot
                next = both.next
            } else if let found = number(at: after) {
                scene = found.value
                next = found.next
            }
        } else if tokens[index].text == "shot", let both = pointed(at: skipFillers(from: index + 1)) {
            scene = both.scene
            shot = both.shot
            next = both.next
        }
        guard let scene else {
            index += 1
            continue
        }
        var take: Int?
        let sceneAlone = shot == nil
        // A shot and a take, in either order
        for _ in 0..<2 {
            let after = skipFillers(from: next)
            guard after < tokens.count else { break }
            if tokens[after].text == "shot", shot == nil {
                let at = skipFillers(from: after + 1)
                if let both = pointed(at: at), both.scene == scene {
                    shot = both.shot
                    next = both.next
                } else if let found = number(at: at) {
                    shot = found.value
                    next = found.next
                }
            } else if tokens[after].text == "take", take == nil,
                      let found = number(at: skipFillers(from: after + 1), soundAlikes: true) {
                take = found.value
                next = found.next
            } else {
                break
            }
        }
        // "Scene three" with nothing after it is only a slate as a clip's very first words
        if sceneAlone && shot == nil && take == nil && opening >= 6 {
            index += 1
            continue
        }
        let span = TimeSpan(start: tokens[opening].start, end: tokens[max(opening, next - 1)].end)
        return SpokenSlate(scene: scene, shot: shot, take: take, span: span)
    }
    return nil
}

/// The slate of every clip that opens with one and names a scene this
/// project has, by path.
public func spokenSlates(in transcripts: [Transcript], outline: StoryboardOutline) -> [String: SpokenSlate] {
    var slates: [String: SpokenSlate] = [:]
    for record in transcripts {
        guard let slate = spokenSlate(in: record), assignment(for: slate.code, in: outline) != nil else { continue }
        slates[record.path] = slate
    }
    return slates
}

/// Where each slate files its clip.
public func slateAssignments(_ slates: [String: SpokenSlate], outline: StoryboardOutline) -> [String: ClipAssignment] {
    var placed: [String: ClipAssignment] = [:]
    for (path, slate) in slates {
        if let found = assignment(for: slate.code, in: outline) { placed[path] = found }
    }
    return placed
}

/// Marks each slate as a stretch to reject, in place of whatever else was
/// marked there: nobody wants "scene three, take two" in the edit.
public func markSlates(_ plan: TrimPlan, slates: [String: SpokenSlate]) -> TrimPlan {
    var marks = plan.marks
    for (path, slate) in slates where slate.span.length > 0 {
        var mine: [TrimMark] = []
        for mark in plan.marks(of: path) {
            for piece in Trimmer.subtract([slate.span], from: mark.span) where piece.length >= 0.2 {
                mine.append(TrimMark(kind: mark.kind, span: piece, shotID: mark.shotID, lineIndex: mark.lineIndex,
                                     line: mark.line, score: mark.score, fromAngle: mark.fromAngle))
            }
        }
        mine.append(TrimMark(kind: .slate, span: slate.span, line: slate.text))
        mine.sort { $0.span.start < $1.span.start }
        marks[path] = mine
    }
    return TrimPlan(marks: marks)
}
