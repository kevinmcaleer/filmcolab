import Foundation

// A story drafted from the footage (issue #680). For a video filmed without a
// script, the person's own AI model reads each clip's summary and words (with
// times) and suggests scenes, beats and the parts of clips that tell them.
// The editor keeps what they want; the server writes it into the script with
// a `// Clip: C0012 0:40-0:52.5` line on each shot, which is read back here
// to file silent clips and to cut the rough cut to just that part.

/// A clip as the story draft reads it: its summary, and its words with times.
public struct StoryClip: Encodable, Equatable, Sendable {
    public let key: String
    public let name: String
    public let seconds: Double
    public let summary: String
    public let transcript: String

    public init(key: String, name: String, seconds: Double, summary: String, transcript: String) {
        self.key = key
        self.name = name
        self.seconds = seconds
        self.summary = summary
        self.transcript = transcript
    }

    /// The server reads at most this much of a clip's words.
    public static let maxTranscript = 3000

    public static func from(_ transcript: Transcript, brief: ClipBrief?) -> StoryClip {
        StoryClip(key: transcript.path, name: transcript.clipName, seconds: transcript.duration,
                  summary: brief?.summary ?? "", transcript: timedTranscript(transcript.words, limit: maxTranscript))
    }
}

/// `m:ss`, as the story draft and clip lines write times.
public func storyClock(_ seconds: Double) -> String {
    let whole = max(Int(seconds.rounded()), 0)
    return "\(whole / 60):" + String(format: "%02d", whole % 60)
}

/// A clip's words as lines that each start with their time, "[0:12] so the
/// left leg", a new line after a pause or every 15 seconds. Over `limit`
/// characters, the start and end are kept.
public func timedTranscript(_ words: [TranscriptWord], limit: Int = StoryClip.maxTranscript,
                            pause: Double = 1.5, every: Double = 15) -> String {
    var lines: [String] = []
    var current: [String] = []
    var began = 0.0
    var lastEnd = -Double.infinity
    for word in words {
        if !current.isEmpty && (word.start - lastEnd > pause || word.start - began >= every) {
            lines.append("[\(storyClock(began))] " + current.joined(separator: " "))
            current = []
        }
        if current.isEmpty { began = word.start }
        current.append(word.text)
        lastEnd = word.end
    }
    if !current.isEmpty { lines.append("[\(storyClock(began))] " + current.joined(separator: " ")) }
    let text = lines.joined(separator: "\n")
    guard text.count > limit else { return text }
    let half = limit / 2 - 2
    return String(text.prefix(half)) + "\n…\n" + String(text.suffix(half))
}

/// A story shape the draft can follow, as the script's Story panel offers it.
public struct StoryShape: Decodable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let beats: [String]

    public init(id: String, name: String, beats: [String]) {
        self.id = id
        self.name = name
        self.beats = beats
    }
}

public struct StoryShapes: Decodable, Equatable, Sendable {
    public let shapes: [StoryShape]
}

/// Part of a clip that tells part of the story.
public struct DraftSelect: Codable, Equatable, Identifiable, Sendable {
    public let key: String
    public let name: String
    public let start: Double
    public let end: Double
    public var title: String
    public let words: String
    public let why: String

    public var id: String { "\(key)@\(start)" }
    /// Nothing is said in it: B-roll
    public var isBRoll: Bool { words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    public var seconds: Double { max(end - start, 0) }

    public init(key: String, name: String, start: Double, end: Double, title: String, words: String, why: String) {
        self.key = key
        self.name = name
        self.start = start
        self.end = end
        self.title = title
        self.words = words
        self.why = why
    }
}

/// One scene of the drafted story.
public struct DraftScene: Codable, Equatable, Identifiable, Sendable {
    public var title: String
    public let beat: String
    public let purpose: String
    public var selects: [DraftSelect]

    public var id: String { "\(title)|\(selects.first?.id ?? "")" }
    public var seconds: Double { selects.reduce(0) { $0 + $1.seconds } }

    public init(title: String, beat: String, purpose: String, selects: [DraftSelect]) {
        self.title = title
        self.beat = beat
        self.purpose = purpose
        self.selects = selects
    }
}

/// The server's draft: scenes in story order, and the clips it left out.
public struct StoryDraft: Decodable, Equatable, Sendable {
    public let shape: String?
    public let scenes: [DraftScene]
    public let unused: [String]
    public let modelLabel: String?
    public let costMicrodollars: Int?

    enum CodingKeys: String, CodingKey {
        case shape, scenes, unused
        case modelLabel = "model_label"
        case costMicrodollars = "cost_microdollars"
    }

    public init(shape: String?, scenes: [DraftScene], unused: [String] = [], modelLabel: String? = nil,
                costMicrodollars: Int? = nil) {
        self.shape = shape
        self.scenes = scenes
        self.unused = unused
        self.modelLabel = modelLabel
        self.costMicrodollars = costMicrodollars
    }

    public var seconds: Double { scenes.reduce(0) { $0 + $1.seconds } }
}

/// What the server says a draft would cost, before anything is sent.
public struct StoryEstimate: Decodable, Equatable, Sendable {
    public let connected: Bool
    public let estimateMicrodollars: Int?
    public let modelLabel: String?

    enum CodingKeys: String, CodingKey {
        case connected
        case estimateMicrodollars = "estimate_microdollars"
        case modelLabel = "model_label"
    }
}

/// Where the kept scenes go in the script.
public enum StoryPlacement: String, Encodable, Sendable {
    /// After what the script already says
    case append
    /// In place of it; the old script is kept as a version
    case replace
}

/// The scenes the editor kept, as the server writes them into the script.
/// A scene with nothing left in it is dropped.
public struct StoryApply: Encodable, Sendable {
    public let scenes: [DraftScene]
    public let mode: StoryPlacement

    public init(scenes: [DraftScene], mode: StoryPlacement) {
        self.scenes = scenes.filter { !$0.selects.isEmpty }
        self.mode = mode
    }
}

/// A clip named on a shot's `// Clip:` line, and the part of it used.
public struct ClipRef: Equatable, Sendable {
    /// The clip's name, with spaces written as underscores
    public let name: String
    public let span: TimeSpan

    public init(name: String, span: TimeSpan) {
        self.name = name
        self.span = span
    }
}

/// A clip's name as a `// Clip:` line writes it: runs of spaces become one underscore.
public func clipRefName(_ clipName: String) -> String {
    clipName.split(whereSeparator: \.isWhitespace).joined(separator: "_")
}

/// `m:ss`, `m:ss.s` or `h:mm:ss` in seconds; nil if it is none of those.
func storySeconds(_ text: Substring) -> Double? {
    let parts = text.split(separator: ":", omittingEmptySubsequences: false)
    guard (2...3).contains(parts.count) else { return nil }
    var total = 0.0
    for (index, part) in parts.enumerated() {
        guard let value = Double(part), value >= 0 else { return nil }
        if index > 0 && value >= 60 { return nil }
        total = total * 60 + value
    }
    return total
}

/// The `// Clip: NAME start-end` lines in a shot's text.
public func clipRefs(in text: String?) -> [ClipRef] {
    guard let text else { return [] }
    var refs: [ClipRef] = []
    for raw in text.split(separator: "\n") {
        let line = raw.trimmingCharacters(in: .whitespaces)
        guard line.hasPrefix("//") else { continue }
        let body = line.dropFirst(2).trimmingCharacters(in: .whitespaces)
        guard body.lowercased().hasPrefix("clip:") else { continue }
        let fields = body.dropFirst(5).split(separator: " ")
        guard fields.count >= 2, let range = fields.last else { continue }
        let ends = range.split(separator: "-")
        guard ends.count == 2, let start = storySeconds(ends[0]), let end = storySeconds(ends[1]), end > start else {
            continue
        }
        refs.append(ClipRef(name: fields.dropLast().joined(separator: "_"), span: TimeSpan(start: start, end: end)))
    }
    return refs
}

/// Silent clips named on a shot's `// Clip:` line, filed under that shot.
/// A clip with words is left to be found by them, as a take.
public func storyFiling(outline: StoryboardOutline, records: [Transcript]) -> [String: ClipAssignment] {
    var silentByName: [String: String] = [:]
    for record in records where wantsPictures(record) { silentByName[clipRefName(record.clipName)] = record.path }
    var filing: [String: ClipAssignment] = [:]
    for scene in outline.scenes {
        for shot in scene.shots {
            for ref in clipRefs(in: shot.markdownContent) {
                if let path = silentByName[ref.name], filing[path] == nil {
                    filing[path] = ClipAssignment(sceneID: scene.id, shotID: shot.id)
                }
            }
        }
    }
    return filing
}

/// "4 scenes, 2:35, from 11 of 14 clips": what a draft holds.
public func draftSummary(_ draft: StoryDraft, clipCount: Int) -> String {
    let scenes = draft.scenes.count == 1 ? "1 scene" : "\(draft.scenes.count) scenes"
    var used: Set<String> = []
    for scene in draft.scenes { for select in scene.selects { used.insert(select.key) } }
    return "\(scenes), \(storyClock(draft.seconds)), from \(used.count) of \(clipCount) clips"
}
