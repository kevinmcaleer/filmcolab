import Foundation

// The Footage tab (epic 618): a whole Final Cut event read once on the Mac,
// then filed under the scenes and shots of the script.

// MARK: Reading a clip (issue #605)

/// Stretches of a clip where nothing is said and the sound is low.
/// `levels` is the loudness (RMS, 0 to 1) of each `window` seconds of the
/// clip. A clip with no sound at all is one long silence.
public func silences(levels: [Float], window: Double, words: [TranscriptWord], duration: Double,
                     minimum: Double = 1.5) -> [TimeSpan] {
    guard window > 0, !levels.isEmpty else {
        return duration >= minimum && words.isEmpty ? [TimeSpan(start: 0, end: duration)] : []
    }
    // Quiet is judged against the clip's own loud parts, with a floor so a
    // clip that is quiet throughout is not called loud
    let sorted = levels.sorted()
    let loud = sorted[Int(Double(sorted.count - 1) * 0.95)]
    let threshold = max(0.003, loud * 0.1)
    var spoken = [Bool](repeating: false, count: levels.count)
    for word in words {
        let first = max(0, Int(word.start / window))
        let last = min(levels.count - 1, Int(word.end / window))
        if first <= last {
            for index in first...last { spoken[index] = true }
        }
    }
    var spans: [TimeSpan] = []
    var runStart: Int?
    for index in 0...levels.count {
        let quiet = index < levels.count && levels[index] < threshold && !spoken[index]
        if quiet {
            if runStart == nil { runStart = index }
        } else if let start = runStart {
            let from = Double(start) * window
            let to = min(duration > 0 ? duration : Double(index) * window, Double(index) * window)
            if to - from >= minimum { spans.append(TimeSpan(start: from, end: to)) }
            runStart = nil
        }
    }
    return spans
}

/// The camera that made a file: what the file says, else a guess from how
/// cameras name their files.
public func cameraName(make: String?, model: String?, fileName: String) -> String? {
    let make = make?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let model = model?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !model.isEmpty {
        if make.isEmpty || model.lowercased().contains(make.lowercased()) || make.lowercased() == "apple" {
            return model
        }
        return "\(make) \(model)"
    }
    if !make.isEmpty { return make }
    let name = fileName.uppercased()
    if name.hasSuffix(".INSV") || name.hasPrefix("VID_") || name.hasPrefix("LRV_") { return "Insta360" }
    if name.hasPrefix("IMG_") { return "iPhone" }
    return nil
}

/// A clip named in FCPXML dragged out of Final Cut: its media file and
/// where its timecode starts.
public struct EventClip: Equatable, Sendable {
    public let url: URL
    public let sourceStart: Double?

    public init(url: URL, sourceStart: Double? = nil) {
        self.url = url
        self.sourceStart = sourceStart
    }
}

/// What Final Cut hands over when an event or clips are dragged from its
/// browser: the event's name, when it says, and the clips' media.
public struct DroppedEvent: Equatable, Sendable {
    public let name: String?
    public let clips: [EventClip]
}

/// An FCPXML time ("86486400/24000s", "5s") in seconds.
public func fcpxmlSeconds(_ value: String) -> Double? {
    let trimmed = value.hasSuffix("s") ? String(value.dropLast()) : value
    let parts = trimmed.split(separator: "/")
    if parts.count == 2, let top = Double(parts[0]), let bottom = Double(parts[1]), bottom != 0 {
        return top / bottom
    }
    return parts.count == 1 ? Double(trimmed) : nil
}

/// Reads the event name and each asset's media file and start out of FCPXML.
public func droppedEvent(fromFCPXML text: String) -> DroppedEvent {
    func firstGroup(_ pattern: String, in source: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators]),
              let match = regex.firstMatch(in: source, range: NSRange(source.startIndex..., in: source)),
              let range = Range(match.range(at: 1), in: source) else { return nil }
        return String(source[range])
    }
    func unescape(_ value: String) -> String {
        value.replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&apos;", with: "'")
            .replacingOccurrences(of: "&amp;", with: "&")
    }
    let name = firstGroup(#"<event\b[^>]*?\bname="([^"]*)""#, in: text).map(unescape)
    var clips: [EventClip] = []
    var seen = Set<URL>()
    // An asset is one tag (older FCPXML, src on the tag) or a tag with a media-rep inside
    if let regex = try? NSRegularExpression(pattern: #"<asset\s([^>]*?)(?:/>|>(.*?)</asset>)"#,
                                            options: [.dotMatchesLineSeparators]) {
        for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let tagRange = Range(match.range(at: 1), in: text) else { continue }
            let tag = String(text[tagRange])
            let body = Range(match.range(at: 2), in: text).map { String(text[$0]) } ?? ""
            guard let raw = firstGroup(#"\bsrc="(file://[^"]+)""#, in: body) ?? firstGroup(#"\bsrc="(file://[^"]+)""#, in: tag),
                  let url = URL(string: unescape(raw)), seen.insert(url).inserted else { continue }
            let start = firstGroup(#"\bstart="([^"]*)""#, in: tag).flatMap(fcpxmlSeconds)
            clips.append(EventClip(url: url, sourceStart: start))
        }
    }
    return DroppedEvent(name: name, clips: clips)
}

// MARK: Matching clips to the whole script (issue #606)

/// A spoken line of the script, and where it sits.
public struct ScriptLine: Equatable, Sendable {
    public let sceneID: Int
    public let shotID: Int
    /// The line's place among the shot's spoken lines
    public let index: Int
    public let text: String
    let tokens: [String]
}

/// Every spoken line of the script, in order.
public func scriptLines(of outline: StoryboardOutline) -> [ScriptLine] {
    var lines: [ScriptLine] = []
    for scene in outline.scenes {
        for shot in scene.shots {
            for (index, text) in spokenLines(shot.markdownContent).enumerated() {
                lines.append(ScriptLine(sceneID: scene.id, shotID: shot.id, index: index, text: text,
                                        tokens: matchTokens(text)))
            }
        }
    }
    return lines
}

/// A take of one script line found in a clip.
public struct LineTake: Equatable, Sendable {
    public let sceneID: Int
    public let shotID: Int
    public let lineIndex: Int
    public let line: String
    public let take: TakeMatch
}

/// What a clip covers: the takes found in it, in the order they were said.
public struct ClipMatch: Equatable, Sendable, Identifiable {
    public let path: String
    public let clipName: String
    public let duration: Double
    public let camera: String?
    public let recordedAt: Double?
    public let takes: [LineTake]
    /// The best take's share of its line's words, 0 when nothing matched
    public let confidence: Double

    public var id: String { path }

    public init(path: String, clipName: String, duration: Double, camera: String? = nil,
                recordedAt: Double? = nil, takes: [LineTake] = [], confidence: Double = 0) {
        self.path = path
        self.clipName = clipName
        self.duration = duration
        self.camera = camera
        self.recordedAt = recordedAt
        self.takes = takes
        self.confidence = confidence
    }

    /// The shots the clip covers, each once, in the order first said.
    public var shotIDs: [Int] {
        var seen = Set<Int>()
        return takes.map(\.shotID).filter { seen.insert($0).inserted }
    }
}

/// Matches whole clips against the whole script. A clip is never guessed:
/// with no take above the threshold it comes back with no takes.
public struct FootageMatcher {
    /// Stricter than the Takes tab's half: a clip is filed on this.
    public var matcher = TakeMatcher(threshold: 0.6)
    /// Lines shorter than this ("Okay.", "Right then") are said everywhere,
    /// so they neither file a clip nor count as missing.
    public var minimumWords = 3

    public init() {}

    /// Whether a line is long enough to file a clip by.
    public func counts(_ line: ScriptLine) -> Bool {
        line.tokens.count >= minimumWords
    }

    public func match(_ transcripts: [Transcript], to outline: StoryboardOutline) -> [ClipMatch] {
        let lines = scriptLines(of: outline).filter(counts)
        // Words become numbers once, so comparing them is cheap: every word
        // of the script gets one, and a word the script never uses is -1
        var numbers: [String: Int] = [:]
        let numbered = lines.map { line in
            line.tokens.map { token -> Int in
                if let known = numbers[token] { return known }
                numbers[token] = numbers.count
                return numbers.count - 1
            }
        }
        return transcripts.map { transcript in
            let heard = TakeMatcher.heard(transcript).map { numbers[$0] ?? -1 }
            return match(transcript, heard: heard, to: lines, numbered: numbered)
        }
    }

    private func match(_ transcript: Transcript, heard: [Int], to lines: [ScriptLine], numbered: [[Int]]) -> ClipMatch {
        var found: [LineTake] = []
        if !heard.isEmpty {
            for (line, tokens) in zip(lines, numbered) {
                for take in matcher.takes(of: tokens, heard: heard, in: transcript) {
                    found.append(LineTake(sceneID: line.sceneID, shotID: line.shotID, lineIndex: line.index,
                                          line: line.text, take: take))
                }
            }
        }
        let kept = Self.withoutOverlaps(found).sorted { $0.take.start < $1.take.start }
        return ClipMatch(path: transcript.path, clipName: transcript.clipName, duration: transcript.duration,
                         camera: transcript.camera, recordedAt: transcript.recordedAt, takes: kept,
                         confidence: kept.map(\.take.score).max() ?? 0)
    }

    /// Two lines that share words can both claim one stretch of a clip: the
    /// closer match keeps it. Stretches that overlap by less than half of
    /// the shorter one both stay.
    static func withoutOverlaps(_ takes: [LineTake]) -> [LineTake] {
        var kept: [LineTake] = []
        let best = takes.sorted {
            if abs($0.take.score - $1.take.score) > 0.0001 { return $0.take.score > $1.take.score }
            return $0.take.start < $1.take.start
        }
        for candidate in best {
            let clashes = kept.contains { other in
                let overlap = min(candidate.take.end, other.take.end) - max(candidate.take.start, other.take.start)
                let shorter = min(candidate.take.end - candidate.take.start, other.take.end - other.take.start)
                return overlap > max(shorter, 0.001) * 0.5
            }
            if !clashes { kept.append(candidate) }
        }
        return kept
    }
}

// MARK: Filing clips under scenes (issue #607)

/// Where a clip was filed by hand.
public struct ClipAssignment: Codable, Equatable, Sendable {
    public let sceneID: Int
    public let shotID: Int?

    public init(sceneID: Int, shotID: Int? = nil) {
        self.sceneID = sceneID
        self.shotID = shotID
    }
}

/// The clips that belong to one project, and the ones filed by hand. Kept
/// on the Mac per project.
public struct FootageLibrary: Codable, Equatable, Sendable {
    public private(set) var paths: [String]
    public private(set) var assignments: [String: ClipAssignment]
    /// Takes chosen by hand as a line's keeper, by `lineKey` (issue #609)
    public private(set) var keepers: [String: KeeperChoice]?
    /// The Final Cut event the clips came from, so marks go back to it (issue #610)
    public var eventName: String?
    /// What the person's AI model made of each clip, by path (epic #674)
    public private(set) var briefs: [String: ClipBrief]?
    /// The shot starts the panel sent for each Final Cut project it checked,
    /// by project name then shot, to tell them from ones tapped by hand (issue #614)
    public private(set) var sentStarts: [String: [String: Double]]?

    public init(paths: [String] = [], assignments: [String: ClipAssignment] = [:]) {
        self.paths = paths
        self.assignments = assignments
    }

    public mutating func add(_ newPaths: [String]) {
        let known = Set(paths)
        var seen = Set<String>()
        paths += newPaths.filter { !known.contains($0) && seen.insert($0).inserted }
    }

    public mutating func remove(_ path: String) {
        paths.removeAll { $0 == path }
        assignments[path] = nil
        briefs?[path] = nil
    }

    /// Keeps what the model said about these clips, replacing what it said before.
    public mutating func keep(briefs new: [String: ClipBrief]) {
        guard !new.isEmpty else { return }
        briefs = (briefs ?? [:]).merging(new) { _, newer in newer }
    }

    /// The starts the panel sent for a Final Cut project, by shot.
    public func sentStarts(for sequence: String) -> [Int: Double] {
        var starts: [Int: Double] = [:]
        for (key, value) in sentStarts?[sequence] ?? [:] {
            if let shotID = Int(key) { starts[shotID] = value }
        }
        return starts
    }

    /// Remembers starts just sent for a Final Cut project.
    public mutating func keep(sentStarts new: [Int: Double], for sequence: String) {
        guard !new.isEmpty else { return }
        var all = sentStarts ?? [:]
        var mine = all[sequence] ?? [:]
        for (shotID, start) in new { mine[String(shotID)] = start }
        all[sequence] = mine
        sentStarts = all
    }

    /// Keeps one take of a line instead of the last complete one; nil goes
    /// back to the last.
    public mutating func keep(_ choice: KeeperChoice?, for key: String) {
        var chosen = keepers ?? [:]
        chosen[key] = choice
        keepers = chosen.isEmpty ? nil : chosen
    }

    /// Files a clip under a scene or shot; nil lets the words decide again.
    public mutating func assign(_ path: String, to assignment: ClipAssignment?) {
        assignments[path] = assignment
    }
}

/// A clip as it is listed under one scene.
public struct SceneClip: Equatable, Sendable, Identifiable {
    public let clip: ClipMatch
    /// The scene's shots the clip covers, in script order
    public let shots: [Shot]
    /// How many takes of this scene's lines are in the clip
    public let takeCount: Int
    public let byHand: Bool
    /// Placed by its name or by the person's AI model, not its words or a hand (epic #674)
    public var guessedBy: ClipGuessSource? = nil

    public var id: String { clip.path }
}

/// A scene with the clips filed under it and what is still missing.
public struct SceneFootage: Equatable, Sendable, Identifiable {
    public let scene: StoryboardScene
    public let clips: [SceneClip]
    /// Shots with lines to say that no clip says and none is filed under
    public let missingShots: [Shot]
    /// Every line that counts, in every shot of the scene, has a take
    public let allCovered: Bool
    /// The scene has lines to say at all
    public let hasLines: Bool

    public var id: Int { scene.id }
}

/// A project's footage, filed.
public struct FootageSort: Equatable, Sendable {
    public let scenes: [SceneFootage]
    public let unsorted: [ClipMatch]
    public let clipCount: Int
    public let filmedSeconds: Double

    public var missingCount: Int { scenes.reduce(0) { $0 + $1.missingShots.count } }
}

/// Files matched clips under the scenes they cover. A clip filed by hand
/// sits only where it was put; otherwise it is listed under each scene it
/// has takes of. A clip with no takes goes where a guess puts it (its shot
/// number, or the person's AI model), and with no guess it is left unsorted.
/// A clip that opens with a spoken slate (`slates`) sits only where the
/// slate says, unless it was filed by hand.
public func sortFootage(_ clips: [ClipMatch], outline: StoryboardOutline,
                        assignments: [String: ClipAssignment] = [:],
                        guesses: [String: ClipGuess] = [:],
                        slates: [String: ClipAssignment] = [:],
                        matcher: FootageMatcher = FootageMatcher()) -> FootageSort {
    let sceneIDs = Set(outline.scenes.map(\.id))
    // A hand filing for a scene that has since been deleted no longer holds
    let filed = assignments.filter { sceneIDs.contains($0.value.sceneID) }
    var coveredLines: [Int: Set<Int>] = [:]
    for take in clips.flatMap(\.takes) {
        coveredLines[take.shotID, default: []].insert(take.lineIndex)
    }
    let slated = slates.filter { sceneIDs.contains($0.value.sceneID) && filed[$0.key] == nil }
    let guessed = guesses.filter { sceneIDs.contains($0.value.assignment.sceneID) && slated[$0.key] == nil }
    let filedShots = Set(filed.values.compactMap(\.shotID))
        .union(guessed.values.compactMap(\.assignment.shotID))
        .union(slated.values.compactMap(\.shotID))
    let ordered = clips.sorted { a, b in
        if let first = a.recordedAt, let second = b.recordedAt, first != second { return first < second }
        return a.clipName.localizedStandardCompare(b.clipName) == .orderedAscending
    }

    var scenes: [SceneFootage] = []
    for scene in outline.scenes {
        var listed: [SceneClip] = []
        for clip in ordered {
            let mine = clip.takes.filter { $0.sceneID == scene.id }
            if let assignment = filed[clip.path] {
                guard assignment.sceneID == scene.id else { continue }
                let covered = Set(mine.map(\.shotID)).union(assignment.shotID.map { [$0] } ?? [])
                listed.append(SceneClip(clip: clip, shots: scene.shots.filter { covered.contains($0.id) },
                                        takeCount: mine.count, byHand: true))
            } else if let assignment = slated[clip.path] {
                guard assignment.sceneID == scene.id else { continue }
                let covered = Set(mine.map(\.shotID)).union(assignment.shotID.map { [$0] } ?? [])
                listed.append(SceneClip(clip: clip, shots: scene.shots.filter { covered.contains($0.id) },
                                        takeCount: mine.count, byHand: false, guessedBy: .slate))
            } else if !mine.isEmpty {
                let covered = Set(mine.map(\.shotID))
                listed.append(SceneClip(clip: clip, shots: scene.shots.filter { covered.contains($0.id) },
                                        takeCount: mine.count, byHand: false))
            } else if clip.takes.isEmpty, let guess = guessed[clip.path], guess.assignment.sceneID == scene.id {
                listed.append(SceneClip(clip: clip, shots: scene.shots.filter { $0.id == guess.assignment.shotID },
                                        takeCount: 0, byHand: false, guessedBy: guess.source))
            }
        }
        var missing: [Shot] = []
        var allCovered = true
        var hasLines = false
        for shot in scene.shots {
            let wanted = spokenLines(shot.markdownContent).enumerated()
                .filter { matchTokens($0.element).count >= matcher.minimumWords }
                .map { $0.offset }
            guard !wanted.isEmpty else { continue }
            hasLines = true
            let have = coveredLines[shot.id] ?? []
            if !wanted.allSatisfy({ have.contains($0) }) { allCovered = false }
            if !wanted.contains(where: { have.contains($0) }) && !filedShots.contains(shot.id) {
                missing.append(shot)
            }
        }
        scenes.append(SceneFootage(scene: scene, clips: listed, missingShots: missing,
                                   allCovered: hasLines && allCovered, hasLines: hasLines))
    }
    let unsorted = ordered.filter {
        $0.takes.isEmpty && filed[$0.path] == nil && guessed[$0.path] == nil && slated[$0.path] == nil
    }
    return FootageSort(scenes: scenes, unsorted: unsorted, clipCount: clips.count,
                       filmedSeconds: clips.reduce(0) { $0 + $1.duration })
}

/// A scene's place and name as the Footage tab and Final Cut keywords show
/// it: "2 Wiring the servo".
public func numberedTitle(of scene: StoryboardScene, in outline: StoryboardOutline) -> String {
    let number = (outline.scenes.firstIndex { $0.id == scene.id } ?? 0) + 1
    return "\(number) \(scene.title)"
}
