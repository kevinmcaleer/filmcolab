import Foundation

// Trim marks (issue #609, epic 618): what is worth keeping in each clip,
// worked out from its words and silences alone.

/// What a stretch of a clip is.
public enum TrimKind: String, Codable, Sendable {
    /// The take of a line to use
    case keeper
    /// A line begun and dropped before a fuller take
    case falseStart
    /// A complete take of a line that has another one kept
    case repeated
    /// No speech and low sound
    case silence
    /// Words that match no line: an ad-lib, or chat between takes
    case offScript
    /// "Scene three, take two" said at the start of a clip (issue #617)
    case slate

    /// Sent to Final Cut as Rejected. Off script is left for the editor.
    public var isRejected: Bool { self == .falseStart || self == .repeated || self == .silence || self == .slate }
}

/// One marked stretch of a clip.
public struct TrimMark: Equatable, Sendable, Identifiable {
    public let kind: TrimKind
    public let span: TimeSpan
    /// The line it is a take of, for keepers, false starts and repeats
    public let shotID: Int?
    public let lineIndex: Int?
    public let line: String?
    /// How much of the line a keeper says (0 to 1), where known
    public let score: Double?
    /// On another angle of the same moment: the clip this mark was copied from
    public let fromAngle: String?

    public init(kind: TrimKind, span: TimeSpan, shotID: Int? = nil, lineIndex: Int? = nil, line: String? = nil,
                score: Double? = nil, fromAngle: String? = nil) {
        self.kind = kind
        self.span = span
        self.shotID = shotID
        self.lineIndex = lineIndex
        self.line = line
        self.score = score
        self.fromAngle = fromAngle
    }

    public var id: String { "\(kind.rawValue)-\(span.start)" }
}

/// A take chosen by hand as a line's keeper: the clip and where the take starts.
public struct KeeperChoice: Codable, Equatable, Sendable {
    public let path: String
    public let start: Double

    public init(path: String, start: Double) {
        self.path = path
        self.start = start
    }
}

/// The key a line's keeper choice is stored under.
public func lineKey(shotID: Int, lineIndex: Int) -> String {
    "\(shotID):\(lineIndex)"
}

/// A project's clips, marked up.
public struct TrimPlan: Equatable, Sendable {
    /// Each clip's marks, by path, in time order and never overlapping
    public let marks: [String: [TrimMark]]

    public func marks(of path: String) -> [TrimMark] { marks[path] ?? [] }

    /// Seconds of keepers in a clip, or in every clip.
    public func keeperSeconds(in path: String? = nil) -> Double {
        var total = 0.0
        if let path {
            for mark in marks(of: path) where mark.kind == .keeper { total += mark.span.length }
            return total
        }
        // A moment kept on three angles is kept once
        for clipMarks in marks.values {
            for mark in clipMarks where mark.kind == .keeper && mark.fromAngle == nil { total += mark.span.length }
        }
        return total
    }

    /// Seconds of keepers of one scene's shots.
    public func keeperSeconds(ofShots shotIDs: Set<Int>) -> Double {
        var total = 0.0
        for clipMarks in marks.values {
            for mark in clipMarks where mark.kind == .keeper && mark.fromAngle == nil {
                if let shotID = mark.shotID, shotIDs.contains(shotID) { total += mark.span.length }
            }
        }
        return total
    }
}

/// Works out the marks. The rules:
/// - the keeper of a line is its last complete take in the whole event
///   (clips in the order filmed), or the one chosen by hand;
/// - an earlier complete take is a repeat, a partial one a false start;
/// - a line restarted inside one take keeps only the last run at it;
/// - silences come from the clip's record;
/// - a few words of a line said just before a take of it are a false start;
/// - three or more other words in a row that are in no take are off script.
public struct Trimmer {
    /// A take with at least this share of its line's words is complete
    public var complete = 0.85
    /// Kept either side of a keeper, where nothing else is in the way
    public var handle = 0.25
    /// Words this far apart are separate stretches of off-script talk
    public var pause = 1.5
    public var minimumOffScriptWords = 3

    public init() {}

    public func plan(clips: [ClipMatch], transcripts: [Transcript],
                     choices: [String: KeeperChoice] = [:]) -> TrimPlan {
        let records = Dictionary(transcripts.map { ($0.path, $0) }, uniquingKeysWith: { _, last in last })
        let order = clips.sorted { a, b in
            if let first = a.recordedAt, let second = b.recordedAt, first != second { return first < second }
            return a.clipName.localizedStandardCompare(b.clipName) == .orderedAscending
        }
        // Every take of every line, in the order said across the event, with
        // a restart inside a take split off as a false start
        var byLine: [String: [Candidate]] = [:]
        var lineOrder: [String] = []
        for (clipIndex, clip) in order.enumerated() {
            // The clip's words as the matcher compares them, worked out once
            let heard = clip.takes.isEmpty ? [] : records[clip.path].map(TakeMatcher.heard) ?? []
            for take in clip.takes {
                let key = lineKey(shotID: take.shotID, lineIndex: take.lineIndex)
                if byLine[key] == nil { lineOrder.append(key) }
                let split = splitRestart(take, in: records[clip.path], heard: heard)
                // A take the matcher also found inside the last one's kept part is the same take
                if let previous = byLine[key]?.last, previous.path == clip.path,
                   take.take.start < previous.span.end - 0.001 {
                    continue
                }
                if let restart = split.restart {
                    byLine[key, default: []].append(Candidate(clipIndex: clipIndex, path: clip.path, take: take,
                                                              span: restart, score: 0, isRestart: true))
                }
                byLine[key, default: []].append(Candidate(clipIndex: clipIndex, path: clip.path, take: take,
                                                          span: split.kept, score: split.score, isRestart: false))
            }
        }

        var marks: [String: [TrimMark]] = [:]
        for key in lineOrder {
            let candidates = byLine[key] ?? []
            let real = candidates.filter { !$0.isRestart }
            let kept = keeper(among: real, choice: choices[key])
            for candidate in candidates {
                let kind: TrimKind
                if let kept, candidate == kept {
                    kind = .keeper
                } else if !candidate.isRestart && candidate.score >= complete {
                    kind = .repeated
                } else {
                    kind = .falseStart
                }
                marks[candidate.path, default: []].append(
                    TrimMark(kind: kind, span: candidate.span, shotID: candidate.take.shotID,
                             lineIndex: candidate.take.lineIndex, line: candidate.take.line,
                             score: kind == .keeper ? candidate.score : nil))
            }
        }

        var finished: [String: [TrimMark]] = [:]
        for clip in order {
            finished[clip.path] = finish(marks[clip.path] ?? [], clip: clip, record: records[clip.path])
        }
        return TrimPlan(marks: finished)
    }

    // MARK: Keepers

    struct Candidate: Equatable {
        let clipIndex: Int
        let path: String
        let take: LineTake
        let span: TimeSpan
        let score: Double
        let isRestart: Bool
    }

    private func keeper(among takes: [Candidate], choice: KeeperChoice?) -> Candidate? {
        if let choice, let chosen = takes.first(where: {
            $0.path == choice.path && abs($0.take.take.start - choice.start) < 0.05
        }) {
            return chosen
        }
        // Takes arrive in the order said, so the last complete one is the keeper
        if let last = takes.last(where: { $0.score >= complete }) { return last }
        // No complete take: the fullest, and of equals the later
        var best: Candidate?
        for take in takes where best == nil || take.score >= (best?.score ?? 0) - 0.0001 {
            best = take
        }
        return best
    }

    /// A line restarted inside one take ("today we build a, today we build a
    /// robot arm") is found as one long take, sometimes cut off at the end.
    /// Where the line's opening words come round again, and what follows says
    /// as much of the line as the whole stretch does, the part before is a
    /// false start. Returns that part, if any, what is kept, and how much of
    /// the line the kept part says.
    func splitRestart(_ take: LineTake, in record: Transcript?,
                      heard: [String]) -> (restart: TimeSpan?, kept: TimeSpan, score: Double) {
        let whole = TimeSpan(start: take.take.start, end: take.take.end)
        let wanted = matchTokens(take.line)
        guard let record, wanted.count >= 2, heard.count == record.words.count else {
            return (nil, whole, take.take.score)
        }
        let inside = record.words.indices.filter {
            record.words[$0].start >= take.take.start - 0.001 && record.words[$0].end <= take.take.end + 0.001
        }
        guard let first = inside.first, let last = inside.last, last > first else {
            return (nil, whole, take.take.score)
        }
        let window = max(wanted.count, Int((Double(wanted.count) * 1.5).rounded(.up)))
        var found: (at: Int, said: Int, end: Int)?
        for start in (first + 1)...last where heard[start] == wanted[0] {
            // The opening must come round again, not just its first word
            guard start + 1 < heard.count, heard[start + 1] == wanted[1] else { continue }
            let stop = min(heard.count, start + window)
            let (rest, _, restEnd) = TakeMatcher.commonRun(wanted, Array(heard[start..<stop]))
            let (all, _, _) = TakeMatcher.commonRun(wanted, Array(heard[first..<stop]))
            if rest >= all, let restEnd { found = (start, rest, start + restEnd) }
        }
        guard let found else { return (nil, whole, take.take.score) }
        let cut = record.words[found.at].start
        return (TimeSpan(start: whole.start, end: cut),
                TimeSpan(start: cut, end: record.words[found.end].end),
                Double(found.said) / Double(wanted.count))
    }

    // MARK: A clip's marks, tidied

    /// Adds silences and off-script talk, gives keepers their handles, and
    /// makes sure no two marks overlap: a keeper gives way to nothing.
    private func finish(_ takes: [TrimMark], clip: ClipMatch, record: Transcript?) -> [TrimMark] {
        let sorted = takes.sorted { $0.span.start < $1.span.start }
        var marks: [TrimMark] = []
        // Keepers first, widened by their handles as far as the neighbours allow
        var lastKeeperEnd = 0.0
        for (index, mark) in sorted.enumerated() where mark.kind == .keeper {
            let before = max(index > 0 ? sorted[index - 1].span.end : 0, lastKeeperEnd)
            let after = index + 1 < sorted.count ? sorted[index + 1].span.start : max(clip.duration, mark.span.end)
            let start = max(min(mark.span.start, max(before, mark.span.start - handle)), lastKeeperEnd, 0)
            let end = max(mark.span.end, min(after, mark.span.end + handle), start)
            lastKeeperEnd = end
            marks.append(TrimMark(kind: .keeper, span: TimeSpan(start: start, end: end), shotID: mark.shotID,
                                  lineIndex: mark.lineIndex, line: mark.line, score: mark.score))
        }
        // Then the rest, each cut back to the room left
        var others = sorted.filter { $0.kind != .keeper }
        for silence in record?.silences ?? [] {
            others.append(TrimMark(kind: .silence, span: silence))
        }
        others += offScript(in: record, around: sorted)
        for mark in others.sorted(by: { $0.span.start < $1.span.start }) {
            for piece in Self.subtract(marks.map(\.span), from: mark.span) where piece.length >= 0.2 {
                marks.append(TrimMark(kind: mark.kind, span: piece, shotID: mark.shotID,
                                      lineIndex: mark.lineIndex, line: mark.line))
            }
        }
        return marks.sorted { $0.span.start < $1.span.start }
    }

    /// Runs of words that are in no take: off-script talk, or the start of
    /// a line abandoned just before a take of it.
    private func offScript(in record: Transcript?, around takes: [TrimMark]) -> [TrimMark] {
        guard let record else { return [] }
        var marks: [TrimMark] = []
        var run: [TranscriptWord] = []
        func close() {
            defer { run = [] }
            guard let last = run.last else { return }
            // A few words of the line said just before a take of it, too few
            // for the matcher to call a take, are a false start all the same.
            // They may follow other talk: the false start is the tail of the run.
            let said = run.map { matchTokens($0.text).joined(separator: " ") }
            let next = takes.first { take in
                take.line != nil && take.span.start >= last.end - 0.001 && take.span.start - last.end <= pause * 2
            }
            var falseFrom: Int?
            if let line = next?.line, said.count >= 2 {
                let wanted = matchTokens(line)
                for start in 0...(said.count - 2) {
                    let tail = Array(said[start...])
                    let (shared, _, _) = TakeMatcher.commonRun(wanted, tail)
                    if shared >= 2 && Double(shared) >= 0.6 * Double(tail.count) {
                        falseFrom = start
                        break
                    }
                }
            }
            let talk = falseFrom.map { Array(run[..<$0]) } ?? run
            if talk.count >= minimumOffScriptWords, let first = talk.first, let end = talk.last?.end {
                marks.append(TrimMark(kind: .offScript, span: TimeSpan(start: first.start, end: end)))
            }
            if let falseFrom, let next {
                marks.append(TrimMark(kind: .falseStart, span: TimeSpan(start: run[falseFrom].start, end: last.end),
                                      shotID: next.shotID, lineIndex: next.lineIndex, line: next.line))
            }
        }
        for word in record.words {
            let middle = (word.start + word.end) / 2
            let taken = takes.contains { $0.span.start <= middle && middle <= $0.span.end }
            if taken {
                close()
            } else {
                if let last = run.last, word.start - last.end > pause { close() }
                run.append(word)
            }
        }
        close()
        return marks
    }

    /// What is left of `span` once every stretch in `taken` is cut out.
    static func subtract(_ taken: [TimeSpan], from span: TimeSpan) -> [TimeSpan] {
        var pieces = [span]
        for cut in taken {
            pieces = pieces.flatMap { piece -> [TimeSpan] in
                guard cut.start < piece.end && cut.end > piece.start else { return [piece] }
                var left: [TimeSpan] = []
                if cut.start > piece.start { left.append(TimeSpan(start: piece.start, end: cut.start)) }
                if cut.end < piece.end { left.append(TimeSpan(start: cut.end, end: piece.end)) }
                return left
            }
        }
        return pieces
    }
}
