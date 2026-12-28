import Foundation

// The best take by delivery (issue #679). The keeper of a line is its last
// complete take; for a line said more than once, the person's own AI model
// compares the takes by what was heard and suggests one. Using a pick is the
// same as choosing that take by hand.

/// One take of a line as the model reads it.
public struct TakeHeard: Encodable, Equatable, Sendable {
    public let clip: String
    public let seconds: Double
    /// Words a second
    public let rate: Double
    /// What was heard, with pauses over half a second shown as "(pause 1.2s)"
    public let words: String

    public init(clip: String, seconds: Double, rate: Double, words: String) {
        self.clip = clip
        self.seconds = seconds
        self.rate = rate
        self.words = words
    }
}

/// A line said more than once, as sent, with the takes it came from.
public struct LineTakes: Encodable, Equatable, Sendable {
    public let line: String
    public let takes: [TakeHeard]
    /// Not sent: the line's key and each take's clip and mark, to use a pick
    public let key: String
    public let marks: [(path: String, mark: TrimMark)]

    enum CodingKeys: String, CodingKey {
        case line, takes
    }

    public init(line: String, takes: [TakeHeard], key: String, marks: [(path: String, mark: TrimMark)]) {
        self.line = line
        self.takes = takes
        self.key = key
        self.marks = marks
    }

    public static func == (left: LineTakes, right: LineTakes) -> Bool {
        left.line == right.line && left.takes == right.takes && left.key == right.key
            && left.marks.map(\.path) == right.marks.map(\.path) && left.marks.map(\.mark) == right.marks.map(\.mark)
    }

    /// Which take is the keeper now.
    public var keeperIndex: Int? { marks.firstIndex { $0.mark.kind == .keeper } }
}

/// The words heard within a span, with longer pauses written in.
public func heardWords(_ words: [TranscriptWord], in span: TimeSpan, pause: Double = 0.5) -> String {
    var parts: [String] = []
    var lastEnd: Double?
    for word in words where word.start >= span.start - 0.05 && word.end <= span.end + 0.05 {
        if let lastEnd, word.start - lastEnd > pause {
            parts.append(String(format: "(pause %.1fs)", word.start - lastEnd))
        }
        parts.append(word.text)
        lastEnd = word.end
    }
    return parts.joined(separator: " ")
}

/// Every line with a keeper and at least one complete repeat, in the order
/// first said, each with its takes in the order said (at most `maxTakes`, the
/// latest kept). At most `limit` lines.
public func linesToCompare(plan: TrimPlan, records: [Transcript], limit: Int = 40,
                           maxTakes: Int = 8) -> [LineTakes] {
    var byPath: [String: Transcript] = [:]
    for record in records { byPath[record.path] = record }
    var order: [String] = []
    var found: [String: [(path: String, mark: TrimMark, at: Double)]] = [:]
    for (path, marks) in plan.marks {
        guard let record = byPath[path] else { continue }
        for mark in marks where (mark.kind == .keeper || mark.kind == .repeated) && mark.fromAngle == nil {
            guard let shotID = mark.shotID, let lineIndex = mark.lineIndex else { continue }
            let key = lineKey(shotID: shotID, lineIndex: lineIndex)
            if found[key] == nil { order.append(key) }
            found[key, default: []].append((path, mark, (record.recordedAt ?? 0) + mark.span.start))
        }
    }
    var lines: [LineTakes] = []
    // Lines in the order first said: by the time of their earliest take, then by key
    func first(_ key: String) -> Double { (found[key] ?? []).map(\.at).min() ?? 0 }
    order.sort { first($0) == first($1) ? $0 < $1 : first($0) < first($1) }
    for key in order {
        let takes = (found[key] ?? []).sorted { $0.at < $1.at }.suffix(maxTakes)
        guard takes.count >= 2, takes.contains(where: { $0.mark.kind == .keeper }) else { continue }
        var heard: [TakeHeard] = []
        for take in takes {
            let record = byPath[take.path]
            let words = heardWords(record?.words ?? [], in: take.mark.span)
            let count = words.split(separator: " ").filter { !$0.hasPrefix("(") && !$0.hasSuffix(")") }.count
            let seconds = take.mark.span.length
            heard.append(TakeHeard(clip: record?.clipName ?? take.path, seconds: (seconds * 10).rounded() / 10,
                                   rate: seconds > 0 ? (Double(count) / seconds * 10).rounded() / 10 : 0,
                                   words: words))
        }
        lines.append(LineTakes(line: takes.first?.mark.line ?? "", takes: heard, key: key,
                               marks: takes.map { ($0.path, $0.mark) }))
    }
    return Array(lines.prefix(limit))
}

/// The model's pick for one line, numbered as sent (from 0).
public struct TakePick: Decodable, Equatable, Sendable {
    public let line: Int
    public let take: Int
    public let why: String
}

public struct TakePicks: Decodable, Equatable, Sendable {
    public let picks: [TakePick]
    public let modelLabel: String?
    public let costMicrodollars: Int?

    enum CodingKeys: String, CodingKey {
        case picks
        case modelLabel = "model_label"
        case costMicrodollars = "cost_microdollars"
    }
}

/// A pick ready to show and use: the line, the take now kept and the take suggested.
public struct BestTakeSuggestion: Equatable, Identifiable, Sendable {
    public let key: String
    public let line: String
    public let current: Int?
    public let suggested: Int
    public let takes: [TakeHeard]
    public let why: String
    /// The suggested take's clip and mark, to choose it
    public let path: String
    public let mark: TrimMark

    public var id: String { key }
    /// The model agrees with the keeper already chosen
    public var agrees: Bool { current == suggested }
}

/// The picks matched back to their lines. Picks for lines not sent are dropped.
public func suggestions(from picks: [TakePick], lines: [LineTakes]) -> [BestTakeSuggestion] {
    var found: [BestTakeSuggestion] = []
    for pick in picks where lines.indices.contains(pick.line) {
        let line = lines[pick.line]
        guard line.marks.indices.contains(pick.take) else { continue }
        let chosen = line.marks[pick.take]
        found.append(BestTakeSuggestion(key: line.key, line: line.line, current: line.keeperIndex, suggested: pick.take,
                                        takes: line.takes, why: pick.why, path: chosen.path, mark: chosen.mark))
    }
    return found
}
