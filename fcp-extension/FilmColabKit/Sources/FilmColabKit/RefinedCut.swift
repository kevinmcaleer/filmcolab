import Foundation

// A refined cut (issue #707, epic 674). The rough cut, once edited, is
// dragged back onto the panel. Each clip on its main storyline is tightened
// from what was heard in it: dead air before the first word and after the
// last, long pauses between words, filler words, and false starts and slates
// still left in. Every change says why and can be turned off. The result
// goes back to Final Cut as a new project, so the two cuts can be compared.

public enum RefineKind: String, CaseIterable, Sendable {
    case head
    case tail
    case pause
    case filler
    case falseStart = "false_start"
    case slate

    public var label: String {
        switch self {
        case .head: return "Dead air before the first word"
        case .tail: return "Dead air after the last word"
        case .pause: return "Long pauses"
        case .filler: return "Filler words"
        case .falseStart: return "False starts"
        case .slate: return "Spoken slates"
        }
    }
}

/// One cut out of one clip on the storyline.
public struct RefineChange: Equatable, Identifiable, Sendable {
    public let kind: RefineKind
    /// Which storyline clip, in the dropped timeline's order
    public let piece: Int
    /// What is cut, in the clip's own media time
    public let span: TimeSpan
    /// Where it starts in the cut as dropped
    public let at: Double
    /// Why, in a few words: "Pause of 1.4 s", "\"um\"", the line of a false start
    public let reason: String

    public var id: String { "\(piece)-\(kind.rawValue)-\(Int((span.start * 100).rounded()))" }
    public var seconds: Double { span.length }
}

public struct RefineSettings: Equatable, Sendable {
    /// A pause between words longer than this is tightened
    public var longPause: Double = 0.7
    /// Breath left either side of a tightened pause
    public var breath: Double = 0.2
    /// Left before the first word and after the last
    public var handle: Double = 0.25
    /// Dead air shorter than this at a clip's ends is left alone
    public var shortest: Double = 0.3
    public var fillers: Set<String> = ["um", "umm", "uh", "uhh", "er", "erm", "ah", "hmm", "mm"]

    public init() {}
}

/// A clip on the storyline is talking when it has at least this many words.
let fewestWordsToTighten = 3

private func bare(_ word: String) -> String {
    word.lowercased().trimmingCharacters(in: .punctuationCharacters.union(.whitespaces))
}

/// What could be cut out of each storyline clip, in the order of the cut.
/// Clips with almost nothing said in them (B-roll on the storyline) are left alone.
public func refineChanges(_ timeline: DroppedTimeline, records: [Transcript], plan: TrimPlan,
                          settings: RefineSettings = RefineSettings()) -> [RefineChange] {
    var byPath: [String: Transcript] = [:]
    for record in records { byPath[record.path] = record }
    var changes: [RefineChange] = []
    for (index, piece) in timeline.pieces.enumerated() {
        guard let record = byPath[piece.path] else { continue }
        let source = piece.source
        let words = record.words.filter { $0.start >= source.start - 0.02 && $0.end <= source.end + 0.02 }
        guard words.count >= fewestWordsToTighten else { continue }
        func add(_ kind: RefineKind, _ start: Double, _ end: Double, _ reason: String) {
            let from = max(start, source.start), to = min(end, source.end)
            guard to - from >= 0.05 else { return }
            changes.append(RefineChange(kind: kind, piece: index, span: TimeSpan(start: from, end: to),
                                        at: piece.offset + from - source.start, reason: reason))
        }

        // Marks the Footage tab made that are still in the cut
        for mark in plan.marks(of: piece.path) where mark.kind == .falseStart || mark.kind == .slate {
            let overlap = min(mark.span.end, source.end) - max(mark.span.start, source.start)
            guard overlap >= mark.span.length * 0.5 else { continue }
            add(mark.kind == .slate ? .slate : .falseStart, mark.span.start, mark.span.end,
                mark.line.map { "\u{201C}\($0)\u{201D}" } ?? (mark.kind == .slate ? "A spoken slate" : "A false start"))
        }

        // The words that stay: fillers come out on their own
        let spoken = words.filter { !settings.fillers.contains(bare($0.text)) }
        for word in words where settings.fillers.contains(bare(word.text)) {
            add(.filler, word.start, word.end, "\u{201C}\(bare(word.text))\u{201D}")
        }
        guard let first = spoken.first, let last = spoken.last else { continue }
        if first.start - settings.handle - source.start >= settings.shortest {
            add(.head, source.start, first.start - settings.handle,
                String(format: "%.1f s before \u{201C}%@\u{201D}", first.start - source.start, first.text))
        }
        if source.end - (last.end + settings.handle) >= settings.shortest {
            add(.tail, last.end + settings.handle, source.end,
                String(format: "%.1f s after \u{201C}%@\u{201D}", source.end - last.end, last.text))
        }
        for (before, after) in zip(spoken, spoken.dropFirst()) {
            let gap = after.start - before.end
            guard gap > settings.longPause else { continue }
            add(.pause, before.end + settings.breath, after.start - settings.breath,
                String(format: "Pause of %.1f s before \u{201C}%@\u{201D}", gap, after.text))
        }
    }
    changes.sort { $0.at == $1.at ? $0.kind.rawValue < $1.kind.rawValue : $0.at < $1.at }
    return changes
}

/// A stretch of a clip that stays, and where it now sits.
public struct RefinedPiece: Equatable, Sendable {
    public let path: String
    public let source: TimeSpan
    /// Where it sat in the cut as dropped, and where it sits now
    public let was: Double
    public let at: Double
    public let sceneID: Int?
}

/// A clip connected to the storyline, moved with what it sat over.
public struct RefinedConnection: Equatable, Sendable {
    public let path: String
    public let source: TimeSpan
    public let at: Double
    public let lane: Int
}

public struct RefinedChapter: Equatable, Sendable {
    public let at: Double
    public let title: String
    public let beats: [String]
}

public struct RefinedCut: Equatable, Sendable {
    public let name: String
    public let pieces: [RefinedPiece]
    public let connected: [RefinedConnection]
    public let chapters: [RefinedChapter]
    public let wasSeconds: Double
    public var seconds: Double { pieces.reduce(0) { $0 + $1.source.length } }
}

/// The parts of `span` that are left after taking `cuts` out of it.
func keptParts(of span: TimeSpan, cutting cuts: [TimeSpan], shortest: Double = 0.1) -> [TimeSpan] {
    var parts: [TimeSpan] = []
    var at = span.start
    for cut in cuts.sorted(by: { $0.start < $1.start }) where cut.end > at {
        if cut.start > at { parts.append(TimeSpan(start: at, end: min(cut.start, span.end))) }
        at = max(at, cut.end)
        if at >= span.end { break }
    }
    if at < span.end { parts.append(TimeSpan(start: at, end: span.end)) }
    return parts.filter { $0.length >= shortest }
}

/// The scene a storyline clip belongs to: the one whose lines take up most
/// of it, else the one the clip is filed under.
func sceneOf(_ piece: TimelinePiece, outline: StoryboardOutline, plan: TrimPlan,
             assignments: [String: ClipAssignment]) -> Int? {
    var sceneOfShot: [Int: Int] = [:]
    for scene in outline.scenes {
        for shot in scene.shots { sceneOfShot[shot.id] = scene.id }
    }
    var overlapOf: [Int: Double] = [:]
    for mark in plan.marks(of: piece.path) where mark.kind == .keeper || mark.kind == .repeated {
        guard let shotID = mark.shotID, let sceneID = sceneOfShot[shotID] else { continue }
        let overlap = min(mark.span.end, piece.source.end) - max(mark.span.start, piece.source.start)
        if overlap > 0 { overlapOf[sceneID, default: 0] += overlap }
    }
    var best: Int?
    var most = 0.0
    for (sceneID, overlap) in overlapOf.sorted(by: { $0.key < $1.key }) where overlap > most {
        best = sceneID
        most = overlap
    }
    if best == nil, let filed = assignments[piece.path], outline.scenes.contains(where: { $0.id == filed.sceneID }) {
        best = filed.sceneID
    }
    return best
}

/// Takes the changes kept (`using`) out of the dropped cut. Connected clips
/// move with what they sat over and lose any part that sat over a cut. A
/// chapter marker starts each scene, in order, with that scene's beats.
public func refinedCut(_ timeline: DroppedTimeline, changes: [RefineChange], using: Set<String>,
                       outline: StoryboardOutline, plan: TrimPlan,
                       assignments: [String: ClipAssignment] = [:]) -> RefinedCut {
    var cutsOf: [Int: [TimeSpan]] = [:]
    for change in changes where using.contains(change.id) { cutsOf[change.piece, default: []].append(change.span) }

    var pieces: [RefinedPiece] = []
    // How cut-as-dropped time maps to new time: (was start, was end, now start)
    var map: [(Double, Double, Double)] = []
    var now = 0.0
    for (index, piece) in timeline.pieces.enumerated() {
        let scene = sceneOf(piece, outline: outline, plan: plan, assignments: assignments)
        for part in keptParts(of: piece.source, cutting: cutsOf[index] ?? []) {
            let was = piece.offset + part.start - piece.source.start
            pieces.append(RefinedPiece(path: piece.path, source: part, was: was, at: now, sceneID: scene))
            map.append((was, was + part.length, now))
            now += part.length
        }
    }

    // A connected clip keeps the parts of it that sat over kept time
    var connected: [RefinedConnection] = []
    for link in timeline.connected {
        let from = link.piece.offset, to = from + link.piece.duration
        for (wasStart, wasEnd, nowStart) in map {
            let begins = max(from, wasStart), stops = min(to, wasEnd)
            guard stops - begins >= 0.1 else { continue }
            let inSource = link.piece.source.start + (begins - from)
            if let previous = connected.last, previous.path == link.piece.path, previous.lane == link.lane,
               abs(previous.source.end - inSource) < 0.01, abs(previous.at + previous.source.length - (nowStart + begins - wasStart)) < 0.01 {
                connected[connected.count - 1] = RefinedConnection(
                    path: previous.path, source: TimeSpan(start: previous.source.start, end: inSource + stops - begins),
                    at: previous.at, lane: previous.lane)
            } else {
                connected.append(RefinedConnection(path: link.piece.path,
                                                   source: TimeSpan(start: inSource, end: inSource + stops - begins),
                                                   at: nowStart + begins - wasStart, lane: link.lane))
            }
        }
    }

    var chapters: [RefinedChapter] = []
    var seen = Set<Int>()
    for piece in pieces {
        guard let sceneID = piece.sceneID, !seen.contains(sceneID),
              let scene = outline.scenes.first(where: { $0.id == sceneID }) else { continue }
        seen.insert(sceneID)
        chapters.append(RefinedChapter(at: piece.at, title: numberedTitle(of: scene, in: outline), beats: scene.beats ?? []))
    }
    return RefinedCut(name: timeline.name ?? "Cut", pieces: pieces, connected: connected, chapters: chapters,
                      wasSeconds: timeline.pieces.reduce(0) { $0 + $1.duration })
}

/// How long each scene runs in the refined cut, against its planned length.
public func refinedSceneLengths(_ cut: RefinedCut, outline: StoryboardOutline) -> [SceneLength] {
    var seconds: [Int: Double] = [:]
    for piece in cut.pieces {
        if let sceneID = piece.sceneID { seconds[sceneID, default: 0] += piece.source.length }
    }
    return outline.scenes.map {
        SceneLength(sceneID: $0.id, title: numberedTitle(of: $0, in: outline), seconds: seconds[$0.id] ?? 0,
                    planned: $0.seconds)
    }
}

/// "Takes 0:42 out: 3:58 from 4:40, 0:58 over the 3:00 target."
public func refinedSummary(_ cut: RefinedCut, targetSeconds: Int?) -> String {
    let saved = Int((cut.wasSeconds - cut.seconds).rounded())
    var text = saved > 0
        ? "Takes \(formatPosition(saved)) out: \(formatPosition(Int(cut.seconds.rounded()))) from \(formatPosition(Int(cut.wasSeconds.rounded())))"
        : "Nothing taken out: \(formatPosition(Int(cut.seconds.rounded())))"
    if let target = targetSeconds, target > 0 {
        let over = Int(cut.seconds.rounded()) - target
        if over > 0 {
            text += ", \(formatPosition(over)) over the \(formatPosition(target)) target"
        } else {
            text += ", within the \(formatPosition(target)) target"
        }
    }
    return text + "."
}

/// The refined cut as a new Final Cut project. Each kept stretch is its own
/// clip on the storyline; connected clips ride above or below the clip they
/// start over; each scene starts with a chapter marker, and its beats.
public func refinedCutFCPXML(_ cut: RefinedCut, name: String, eventName: String, records: [Transcript]) -> String {
    var byPath: [String: Transcript] = [:]
    for record in records { byPath[record.path] = record }
    var width = 1920, height = 1080, fps = 25.0
    for piece in cut.pieces {
        guard let record = byPath[piece.path], let w = record.width, let h = record.height else { continue }
        width = w
        height = h
        if let rate = record.frameRate, rate > 0 { fps = rate }
        break
    }
    let (frameNumerator, timescale) = frameDuration(for: fps)
    func frames(_ seconds: Double) -> Int { Int((max(seconds, 0) * fps).rounded()) }
    func time(_ count: Int) -> String { count == 0 ? "0s" : "\(count * frameNumerator)/\(timescale)s" }
    let resources = FCPResources(records: records, fallbackRate: fps)
    let timelineFormat = resources.format(frameNumerator, timescale, width, height)
    let oneFrame = time(1)
    let pad = "                        "

    var spine: [String] = []
    var offset = 0
    var chapters = cut.chapters
    var links = cut.connected.sorted { $0.at < $1.at }
    for (index, piece) in cut.pieces.enumerated() {
        let length = max(1, frames(piece.source.length))
        guard let clip = resources.source(piece.path) else { continue }
        let begins = piece.at, ends = index + 1 < cut.pieces.count ? cut.pieces[index + 1].at : piece.at + piece.source.length
        let start = clip.origin + piece.source.start
        spine.append("\(pad)<asset-clip ref=\"\(clip.id)\" name=\"\(clip.name)\" offset=\"\(time(offset))\" start=\"\(clip.time(start))\" duration=\"\(time(length))\"\(clip.formatAttribute) tcFormat=\"NDF\">")
        // Connected clips that start over this one, placed in its own time
        while let link = links.first, link.at < ends || index == cut.pieces.count - 1 {
            links.removeFirst()
            guard let above = resources.source(link.path) else { continue }
            let at = clip.time(start + max(0, link.at - begins))
            spine.append("\(pad)    <asset-clip ref=\"\(above.id)\" lane=\"\(link.lane)\" name=\"\(above.name)\" offset=\"\(at)\" start=\"\(above.time(above.origin + link.source.start))\" duration=\"\(time(max(1, frames(link.source.length))))\"\(above.formatAttribute) tcFormat=\"NDF\"/>")
        }
        while let chapter = chapters.first, chapter.at < ends || index == cut.pieces.count - 1 {
            chapters.removeFirst()
            let at = clip.time(start + max(0, chapter.at - begins))
            spine.append("\(pad)    <chapter-marker start=\"\(at)\" duration=\"\(oneFrame)\" value=\"\(xmlEscape(chapter.title))\" posterOffset=\"0s\"/>")
            for beat in chapter.beats {
                spine.append("\(pad)    <marker start=\"\(at)\" duration=\"\(oneFrame)\" value=\"\(xmlEscape("Beat: \(beat)"))\"/>")
            }
        }
        spine.append("\(pad)</asset-clip>")
        offset += length
    }

    var lines = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>", "<!DOCTYPE fcpxml>", "<fcpxml version=\"1.11\">", "    <resources>"]
    lines += resources.lines
    lines += ["    </resources>", "    <library>", "        <event name=\"\(xmlEscape(eventName))\">",
              "            <project name=\"\(xmlEscape(name))\">",
              "                <sequence format=\"\(timelineFormat)\" duration=\"\(time(offset))\" tcStart=\"0s\" tcFormat=\"NDF\" audioLayout=\"stereo\" audioRate=\"48k\">",
              "                    <spine>"]
    lines += spine
    lines += ["                    </spine>", "                </sequence>", "            </project>", "        </event>",
              "    </library>", "</fcpxml>"]
    return lines.joined(separator: "\n") + "\n"
}
