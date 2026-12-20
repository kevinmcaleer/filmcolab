import Foundation

/// A word heard in a clip, with when it was said (issue #391).
public struct TranscriptWord: Codable, Equatable, Sendable {
    public let text: String
    public let start: Double
    public let end: Double

    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }
}

/// A stretch of a clip, in seconds from its start.
public struct TimeSpan: Codable, Equatable, Sendable {
    public let start: Double
    public let end: Double

    public init(start: Double, end: Double) {
        self.start = start
        self.end = end
    }

    public var length: Double { max(0, end - start) }
}

/// What the panel knows about a recorded clip, read once on the Mac: its
/// words (issue #391) and, for the Footage tab (issue #605), when and on
/// what it was recorded and where nothing is said.
public struct Transcript: Codable, Equatable, Sendable {
    public let clipName: String
    public let path: String
    public let duration: Double
    public let words: [TranscriptWord]
    /// The clip's picture, for dropping a take back in at the right size
    public let frameRate: Double?
    public let width: Int?
    public let height: Int?
    /// When the clip was recorded, in seconds since 1970
    public let recordedAt: Double?
    /// The camera that made the file, such as "iPhone 16 Pro"
    public let camera: String?
    /// Stretches with no speech and low sound. Nil in a record made before
    /// the Footage tab, which is then read again.
    public let silences: [TimeSpan]?
    /// The file's size and change time when it was read, to notice a new file
    public let fileSize: Int?
    public let fileModified: Double?
    /// Where the clip's own timecode starts, in seconds, as Final Cut gave it
    /// when the clip was dragged from its browser. Ranges sent back to Final
    /// Cut are counted from here (issue #610).
    public let sourceStart: Double?
    /// How loud the clip is over time, to line cameras up by their sound
    /// (issue #611). Nil in a record made before this was kept.
    public let sound: SoundEnvelope?

    public init(clipName: String, path: String, duration: Double, words: [TranscriptWord],
                frameRate: Double? = nil, width: Int? = nil, height: Int? = nil,
                recordedAt: Double? = nil, camera: String? = nil, silences: [TimeSpan]? = nil,
                fileSize: Int? = nil, fileModified: Double? = nil, sourceStart: Double? = nil,
                sound: SoundEnvelope? = nil) {
        self.sound = sound
        self.clipName = clipName
        self.path = path
        self.duration = duration
        self.words = words
        self.frameRate = frameRate
        self.width = width
        self.height = height
        self.recordedAt = recordedAt
        self.camera = camera
        self.silences = silences
        self.fileSize = fileSize
        self.fileModified = fileModified
        self.sourceStart = sourceStart
    }

    /// The same record, knowing where the clip's timecode starts.
    public func with(sourceStart: Double?) -> Transcript {
        Transcript(clipName: clipName, path: path, duration: duration, words: words, frameRate: frameRate,
                   width: width, height: height, recordedAt: recordedAt, camera: camera, silences: silences,
                   fileSize: fileSize, fileModified: fileModified, sourceStart: sourceStart, sound: sound)
    }

    /// The file on disk is not the one this record was read from, or the
    /// record is from before silences were kept: read the clip again.
    public func isStale(fileSize: Int?, fileModified: Double?) -> Bool {
        if silences == nil { return true }
        if let fileSize, let known = self.fileSize, fileSize != known { return true }
        if let fileModified, let known = self.fileModified, abs(fileModified - known) > 1 { return true }
        return false
    }
}

/// Where a script line is said in a clip, and how closely (0 to 1).
public struct TakeMatch: Equatable, Sendable {
    public let clipName: String
    public let path: String
    public let start: Double
    public let end: Double
    public let score: Double
}

/// The lines of a shot that are said aloud: not directions (`!`), titles
/// (`#`), speakers (`@`), comments and cues (`//`), transitions (`>`) or
/// parentheticals. Mirrors `spoken_text` on the server.
public func spokenLines(_ markdown: String?) -> [String] {
    (markdown ?? "").split(separator: "\n", omittingEmptySubsequences: true)
        .map { $0.trimmingCharacters(in: .whitespaces) }
        .filter { line in
            guard !line.isEmpty else { return false }
            if line.hasPrefix("!") || line.hasPrefix("#") || line.hasPrefix("@") || line.hasPrefix("//")
                || line.hasPrefix(">") { return false }
            if line.hasPrefix("(") && line.hasSuffix(")") { return false }
            return true
        }
}

/// Everything that is not part of a word, built once.
private let wordSeparators = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "'")).inverted

/// Lowercase words without punctuation, for matching speech to the script.
public func matchTokens(_ text: String) -> [String] {
    // Plain English text, which is nearly all of it, is split byte by byte:
    // a whole event is hundreds of thousands of words (issue #606)
    var tokens: [String] = []
    var current: [UInt8] = []
    func close() {
        while current.first == 39 { current.removeFirst() }
        while current.last == 39 { current.removeLast() }
        if !current.isEmpty { tokens.append(String(decoding: current, as: UTF8.self)) }
        current.removeAll(keepingCapacity: true)
    }
    for byte in text.utf8 {
        switch byte {
        case 65...90: current.append(byte + 32)
        case 97...122, 48...57, 39: current.append(byte)
        case 128...: return anyTokens(text)
        default: close()
        }
    }
    close()
    return tokens
}

/// The same for text with accents, curly apostrophes or other alphabets.
private func anyTokens(_ text: String) -> [String] {
    text.lowercased()
        .replacingOccurrences(of: "’", with: "'")
        .components(separatedBy: wordSeparators)
        .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "'")) }
        .filter { !$0.isEmpty }
}

/// Finds where script lines are said in transcripts. A take is a stretch of
/// a clip whose words share most of the line's words in order (the longest
/// common subsequence); a clip can hold several takes of the same line.
public struct TakeMatcher {
    /// The least share of a line's words a take must have
    public var threshold: Double
    /// How much longer than the line a take's stretch of words may be
    public var slack: Double

    public init(threshold: Double = 0.5, slack: Double = 1.5) {
        self.threshold = threshold
        self.slack = slack
    }

    /// The takes of `line` in `transcripts`, best first; ties go to the later
    /// take, as the last take is usually the keeper.
    public func takes(of line: String, in transcripts: [Transcript]) -> [TakeMatch] {
        let wanted = matchTokens(line)
        guard !wanted.isEmpty else { return [] }
        var found: [TakeMatch] = []
        for transcript in transcripts {
            found += takes(of: wanted, in: transcript)
        }
        return found.sorted { a, b in
            if abs(a.score - b.score) > 0.0001 { return a.score > b.score }
            if a.path != b.path { return a.path > b.path }
            return a.start > b.start
        }
    }

    /// A transcript's words as the matcher compares them.
    static func heard(_ transcript: Transcript) -> [String] {
        transcript.words.map { matchTokens($0.text).joined(separator: " ") }
    }

    func takes(of wanted: [String], in transcript: Transcript) -> [TakeMatch] {
        takes(of: wanted, heard: Self.heard(transcript), in: transcript)
    }

    /// `heard` is `Self.heard(transcript)`, passed in so a whole script can be
    /// matched against a clip without splitting its words again (issue #606).
    /// Words can be anything that compares: the Footage tab numbers them
    /// first, which is much quicker over a whole event.
    func takes<Word: Hashable>(of wanted: [Word], heard: [Word], in transcript: Transcript) -> [TakeMatch] {
        guard !wanted.isEmpty, heard.count == transcript.words.count else { return [] }
        let window = max(wanted.count, Int((Double(wanted.count) * slack).rounded(.up)))
        let wantedSet = Set(wanted)
        // A stretch can only reach the threshold if enough of its words are
        // in the line at all: counting them first skips most of the clip
        let need = max(1, Int((threshold * Double(wanted.count)).rounded(.up)))
        var inLine = [0]
        inLine.reserveCapacity(heard.count + 1)
        for word in heard {
            inLine.append(inLine[inLine.count - 1] + (wantedSet.contains(word) ? 1 : 0))
        }
        var matches: [TakeMatch] = []
        var index = 0
        while index < heard.count {
            // A take starts on a word of the line
            guard wantedSet.contains(heard[index]) else { index += 1; continue }
            let stop = min(heard.count, index + window)
            guard inLine[stop] - inLine[index] >= need else { index += 1; continue }
            var anchor = index
            var (length, first, last) = Self.commonRun(wanted, Array(heard[anchor..<stop]))
            // The stretch began on a word the line shares with what was said
            // just before ("the", "a"): measure again from the take's own
            // first word, so its end is not cut short (issue #606)
            while let lead = first, lead > 0 {
                anchor += lead
                (length, first, last) = Self.commonRun(wanted, Array(heard[anchor..<min(heard.count, anchor + window)]))
            }
            let score = Double(length) / Double(wanted.count)
            if score >= threshold, let first, let last {
                let start = transcript.words[anchor + first].start
                let end = transcript.words[anchor + last].end
                // Keep the better of two overlapping takes
                if let previous = matches.last, start < previous.end {
                    if score > previous.score {
                        matches[matches.count - 1] = TakeMatch(clipName: transcript.clipName, path: transcript.path,
                                                               start: start, end: end, score: score)
                    }
                } else {
                    matches.append(TakeMatch(clipName: transcript.clipName, path: transcript.path,
                                             start: start, end: end, score: score))
                }
                index = anchor + max(1, last)
            } else {
                index += 1
            }
        }
        return matches
    }

    /// The longest common subsequence's length, and the first and last
    /// positions in `heard` that it uses.
    static func commonRun<Word: Equatable>(_ wanted: [Word], _ heard: [Word]) -> (Int, Int?, Int?) {
        let rows = wanted.count, cols = heard.count
        guard rows > 0, cols > 0 else { return (0, nil, nil) }
        var table = Array(repeating: Array(repeating: 0, count: cols + 1), count: rows + 1)
        for i in 1...rows {
            for j in 1...cols {
                table[i][j] = wanted[i - 1] == heard[j - 1]
                    ? table[i - 1][j - 1] + 1
                    : max(table[i - 1][j], table[i][j - 1])
            }
        }
        var i = rows, j = cols
        var first: Int?, last: Int?
        while i > 0 && j > 0 {
            if wanted[i - 1] == heard[j - 1] {
                if last == nil { last = j - 1 }
                first = j - 1
                i -= 1
                j -= 1
            } else if table[i - 1][j] >= table[i][j - 1] {
                i -= 1
            } else {
                j -= 1
            }
        }
        return (table[rows][cols], first, last)
    }
}

/// FCPXML that drops one take, a range of a clip on disk, onto the timeline
/// as an asset clip (issue #391). Times are rounded to the clip's frames.
public func takeFCPXML(_ take: TakeMatch, clipDuration: Double, frameRate: Double, width: Int, height: Int,
                       padding: Double = 0.25, sourceStart: Double = 0) -> String {
    let fps = frameRate > 0 ? frameRate : 25
    let (frameNumerator, timescale) = frameDuration(for: fps)
    func time(_ seconds: Double) -> String {
        let frames = Int((max(seconds, 0) * fps).rounded())
        return "\(frames * frameNumerator)/\(timescale)s"
    }
    let start = max(0, take.start - padding)
    let end = min(clipDuration > 0 ? clipDuration : take.end + padding, take.end + padding)
    let url = URL(fileURLWithPath: take.path).absoluteString
    let name = xmlEscape(take.clipName)
    return """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE fcpxml>
    <fcpxml version="1.11">
        <resources>
            <format id="r1" frameDuration="\(frameNumerator)/\(timescale)s" width="\(width)" height="\(height)"/>
            <asset id="r2" name="\(name)" start="\(time(sourceStart))" duration="\(time(clipDuration))" hasVideo="1" hasAudio="1" format="r1" audioSources="1" audioChannels="2">
                <media-rep kind="original-media" src="\(xmlEscape(url))"/>
            </asset>
        </resources>
        <asset-clip ref="r2" name="\(name)" offset="0s" start="\(time(sourceStart + start))" duration="\(time(end - start))" format="r1" tcFormat="NDF"/>
    </fcpxml>
    """
}

/// A frame's length as numerator/timescale, exact for the usual rates
public func frameDuration(for fps: Double) -> (Int, Int) {
    let known: [(Double, Int, Int)] = [(23.976, 1001, 24000), (29.97, 1001, 30000), (59.94, 1001, 60000)]
    if let match = known.first(where: { abs($0.0 - fps) < 0.01 }) { return (match.1, match.2) }
    let rounded = max(1, Int(fps.rounded()))
    return (100, rounded * 100)
}

func xmlEscape(_ text: String) -> String {
    text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
}
