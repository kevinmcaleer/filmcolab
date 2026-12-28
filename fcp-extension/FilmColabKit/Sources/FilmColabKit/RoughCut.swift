import Foundation

// The rough cut (issue #613, epic 618): a new Final Cut project with the
// keeper of every line in script order, a gap where a shot has no footage,
// a chapter marker per scene and a to-do marker on anything to check.

/// B-roll that rides above a spoken piece: filed under a shot that has its
/// own spoken takes, or a B-roll shot just after the line it shows (issue #706).
public struct RoughCutOverlay: Equatable, Sendable {
    public let path: String
    public let seconds: Double
    /// Where in the B-roll clip it starts
    public let start: Double
    /// How far into the spoken piece it comes in
    public let at: Double

    public init(path: String, seconds: Double, start: Double = 0, at: Double = 0) {
        self.path = path
        self.seconds = seconds
        self.start = start
        self.at = at
    }
}

/// One clip, or gap, of the rough cut.
public struct RoughCutPiece: Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable {
        /// The keeper of one or more lines
        case take
        /// A clip filed by hand under a shot nothing is said in
        case filed
        /// Nothing was found for the shot
        case missing
    }

    public let kind: Kind
    public let sceneID: Int
    public let shotID: Int
    /// "2.3 Close on the servo": the scene's and the shot's number, and the shot's title
    public let label: String
    /// The clip on disk; nil for a gap
    public let path: String?
    /// The part of the clip used; for a gap, from zero to its length
    public let span: TimeSpan
    /// The scene's title, on the scene's first piece
    public let chapter: String?
    /// Why the editor should look at this piece, if they should
    public let check: String?
    public let overlay: RoughCutOverlay?

    public init(kind: Kind, sceneID: Int, shotID: Int, label: String, path: String? = nil, span: TimeSpan,
                chapter: String? = nil, check: String? = nil, overlay: RoughCutOverlay? = nil) {
        self.kind = kind
        self.sceneID = sceneID
        self.shotID = shotID
        self.label = label
        self.path = path
        self.span = span
        self.chapter = chapter
        self.check = check
        self.overlay = overlay
    }

    func with(span: TimeSpan? = nil, check: String? = nil, overlay: RoughCutOverlay? = nil) -> RoughCutPiece {
        RoughCutPiece(kind: kind, sceneID: sceneID, shotID: shotID, label: label, path: path,
                      span: span ?? self.span, chapter: chapter, check: check ?? self.check,
                      overlay: overlay ?? self.overlay)
    }
}

/// The whole rough cut, in script order.
public struct RoughCut: Equatable, Sendable {
    public let pieces: [RoughCutPiece]

    public init(pieces: [RoughCutPiece]) {
        self.pieces = pieces
    }

    public var seconds: Double {
        var total = 0.0
        for piece in pieces { total += piece.span.length }
        return total
    }

    /// Shots with nothing found for them.
    public var missingCount: Int {
        var count = 0
        for piece in pieces where piece.kind == .missing { count += 1 }
        return count
    }

    /// Pieces that carry a to-do marker, the missing ones aside.
    public var checkCount: Int {
        var count = 0
        for piece in pieces where piece.kind != .missing && piece.check != nil { count += 1 }
        return count
    }

    /// Whether there is any footage in it at all.
    public var hasFootage: Bool {
        pieces.contains { $0.kind != .missing }
    }
}

/// Lays the keepers out in script order. The rules:
/// - a shot's keepers follow its lines; keepers that run on from each other
///   in one clip stay one piece;
/// - a shot with no keeper takes the clips filed under it by hand, each cut
///   to the part its `// Clip:` line names, else to the shot's planned
///   length, or a gap of that length when there are none;
/// - a clip filed under a shot that has keepers is B-roll: it rides over them;
/// - a keeper that says less than `complete` of its line is flagged to check;
/// - a B-roll shot just after a spoken piece in its scene rides above that
///   piece instead of cutting away from it, ending with it (issue #706).
public func roughCut(outline: StoryboardOutline, plan: TrimPlan, records: [Transcript],
                     assignments: [String: ClipAssignment] = [:], complete: Double = 0.85,
                     joinWithin: Double = 0.5, bRollOver: Bool = true) -> RoughCut {
    var byPath: [String: Transcript] = [:]
    for record in records { byPath[record.path] = record }

    struct Keeper {
        let path: String
        let mark: TrimMark
    }
    var keepers: [Int: [Keeper]] = [:]
    for (path, marks) in plan.marks where byPath[path] != nil {
        for mark in marks where mark.kind == .keeper && mark.fromAngle == nil {
            if let shotID = mark.shotID { keepers[shotID, default: []].append(Keeper(path: path, mark: mark)) }
        }
    }
    var filed: [Int: [String]] = [:]
    for (path, assignment) in assignments where byPath[path] != nil {
        if let shotID = assignment.shotID { filed[shotID, default: []].append(path) }
    }

    var pieces: [RoughCutPiece] = []
    for (sceneIndex, scene) in outline.scenes.enumerated() {
        var chapter: String? = numberedTitle(of: scene, in: outline)
        var shotNumber = 0
        for shot in scene.shots where shot.takesTime {
            shotNumber += 1
            let label = "\(sceneIndex + 1).\(shotNumber) \(shot.title)"
            let planned = Double(max(shot.seconds, 1))
            let said = (keepers[shot.id] ?? []).sorted { first, second in
                let a = first.mark.lineIndex ?? 0, b = second.mark.lineIndex ?? 0
                if a != b { return a < b }
                if first.path != second.path { return first.path < second.path }
                return first.mark.span.start < second.mark.span.start
            }
            var speaking: Set<String> = []
            for keeper in said { speaking.insert(keeper.path) }
            var extra: [String] = []
            for path in (filed[shot.id] ?? []).sorted() where !speaking.contains(path) { extra.append(path) }

            if said.isEmpty && extra.isEmpty {
                pieces.append(RoughCutPiece(kind: .missing, sceneID: scene.id, shotID: shot.id, label: label,
                                            span: TimeSpan(start: 0, end: planned), chapter: chapter,
                                            check: "Missing: shot \(label)"))
                chapter = nil
                continue
            }
            if said.isEmpty {
                // A shot from a story draft names the part of the clip to use (issue #680)
                let refs = clipRefs(in: shot.markdownContent)
                for path in extra {
                    let duration = byPath[path]?.duration ?? planned
                    var span = TimeSpan(start: 0, end: min(duration, planned))
                    if let name = byPath[path].map({ clipRefName($0.clipName) }),
                       let ref = refs.first(where: { $0.name == name }) {
                        span = TimeSpan(start: min(ref.span.start, duration), end: min(ref.span.end, duration))
                    }
                    guard span.length > 0 else { continue }
                    pieces.append(RoughCutPiece(kind: .filed, sceneID: scene.id, shotID: shot.id, label: label,
                                                path: path, span: span, chapter: chapter))
                    chapter = nil
                }
                continue
            }

            let firstOfShot = pieces.count
            var spoken = 0.0
            for keeper in said {
                let span = keeper.mark.span
                guard span.length > 0 else { continue }
                var check: String?
                if let score = keeper.mark.score, score < complete {
                    check = "Check this take: \(Int((score * 100).rounded()))% of the line was heard"
                }
                spoken += span.length
                if pieces.count > firstOfShot, let last = pieces.last, last.path == keeper.path,
                   span.start >= last.span.end - 0.01, span.start - last.span.end <= joinWithin {
                    pieces[pieces.count - 1] = last.with(span: TimeSpan(start: last.span.start, end: span.end),
                                                         check: last.check ?? check)
                    // The join's own length counts too
                    spoken += max(0, span.start - last.span.end)
                    continue
                }
                pieces.append(RoughCutPiece(kind: .take, sceneID: scene.id, shotID: shot.id, label: label,
                                            path: keeper.path, span: span, chapter: chapter, check: check))
                chapter = nil
            }
            if let path = extra.first, pieces.count > firstOfShot, let record = byPath[path] {
                let length = min(record.duration, spoken)
                if length > 0 {
                    pieces[firstOfShot] = pieces[firstOfShot].with(overlay: RoughCutOverlay(path: path, seconds: length))
                }
            }
        }
    }
    return RoughCut(pieces: bRollOver ? layBRollOver(pieces, outline: outline) : pieces)
}

/// Whether a shot is B-roll by its camera direction: "B-ROLL", "B ROLL" or "BROLL".
func isBRollShot(_ shot: Shot) -> Bool {
    let direction = (shot.cameraDirection ?? "").uppercased().replacingOccurrences(of: "-", with: "")
        .replacingOccurrences(of: " ", with: "")
    return direction.contains("BROLL")
}

/// A clip filed under a B-roll shot that comes straight after a spoken piece
/// in the same scene goes above that piece (issue #706): the line plays on
/// and the B-roll shows what it talks about, ending with it. A spoken piece
/// carries one B-roll; any more stay in the cut as their own pieces.
func layBRollOver(_ pieces: [RoughCutPiece], outline: StoryboardOutline) -> [RoughCutPiece] {
    var shots: [Int: Shot] = [:]
    for scene in outline.scenes { for shot in scene.shots { shots[shot.id] = shot } }
    var laid: [RoughCutPiece] = []
    for piece in pieces {
        if piece.kind == .filed, let path = piece.path, let shot = shots[piece.shotID], isBRollShot(shot),
           let last = laid.last, last.kind == .take, last.sceneID == piece.sceneID, last.overlay == nil,
           piece.chapter == nil {
            let seconds = min(piece.span.length, last.span.length)
            if seconds > 0 {
                laid[laid.count - 1] = last.with(overlay: RoughCutOverlay(path: path, seconds: seconds,
                                                                          start: piece.span.start,
                                                                          at: last.span.length - seconds))
                continue
            }
        }
        laid.append(piece)
    }
    return laid
}

/// The rough cut as an FCPXML project. The timeline takes its size and
/// frame rate from the first clip with a picture; every piece starts on a
/// timeline frame. Each piece's note carries its FilmColab shot id, and a
/// scene's first piece a marker for each of its story beats (`beats`, by scene).
/// A piece from a clip that is one of a group of angles (`groups`) goes in
/// as that group's multicam clip, so the angle can be switched on the timeline.
public func roughCutFCPXML(name: String, eventName: String, cut: RoughCut, records: [Transcript],
                           beats: [Int: [String]] = [:], groups: [AngleGroup] = [],
                           groupScenes: [String: String] = [:], names: AngleNames = AngleNames()) -> String {
    var byPath: [String: Transcript] = [:]
    for record in records { byPath[record.path] = record }

    // The timeline's format
    var width = 1920, height = 1080, fps = 25.0
    for piece in cut.pieces {
        guard let path = piece.path, let record = byPath[path], let w = record.width, let h = record.height else {
            continue
        }
        width = w
        height = h
        if let rate = record.frameRate, rate > 0 { fps = rate }
        break
    }
    let (frameNumerator, timescale) = frameDuration(for: fps)
    func timelineTime(_ frames: Int) -> String {
        frames == 0 ? "0s" : "\(frames * frameNumerator)/\(timescale)s"
    }
    func timelineFrames(_ seconds: Double) -> Int {
        max(1, Int((max(seconds, 0) * fps).rounded()))
    }

    let resources = FCPResources(records: records, fallbackRate: fps)
    let timelineFormat = resources.format(frameNumerator, timescale, width, height)
    var grouped: [String: AngleGroup] = [:]
    for group in groups {
        for member in group.members { grouped[member.path] = group }
    }

    let pad = "                        "
    let oneFrame = timelineTime(1)
    var spine: [String] = []
    var offset = 0
    for piece in cut.pieces {
        let frames = timelineFrames(piece.span.length)
        let note = "\(pad)    <note>FilmColab shot \(piece.shotID)</note>"
        var markers: [String] = []
        func mark(at start: String) {
            if let chapter = piece.chapter {
                markers.append("\(pad)    <chapter-marker start=\"\(start)\" duration=\"\(oneFrame)\" value=\"\(xmlEscape(chapter))\" posterOffset=\"0s\"/>")
                // The scene's story beats, so the story's shape shows on the timeline
                for beat in beats[piece.sceneID] ?? [] {
                    markers.append("\(pad)    <marker start=\"\(start)\" duration=\"\(oneFrame)\" value=\"\(xmlEscape("Beat: \(beat)"))\"/>")
                }
            }
            if let check = piece.check {
                markers.append("\(pad)    <marker start=\"\(start)\" duration=\"\(oneFrame)\" value=\"\(xmlEscape(check))\" completed=\"0\"/>")
            }
        }
        if let path = piece.path, let group = grouped[path],
           let multi = resources.multicam(for: group, name: angleGroupName(of: group, scene: groupScenes[group.id]),
                                          names: names),
           let angle = multi.angleOf[path], let began = multi.starts[path] {
            let start = multi.time(began + piece.span.start)
            // The lead camera is seen and heard; a take only another camera has is that camera's
            let isLead = group.isLead(path)
            let video = isLead ? multi.videoAngle : (multi.pictured.contains(angle) ? angle : multi.videoAngle)
            let audio = isLead ? multi.audioAngle : angle
            spine.append("\(pad)<mc-clip ref=\"\(multi.id)\" name=\"\(xmlEscape(piece.label))\" offset=\"\(timelineTime(offset))\" start=\"\(start)\" duration=\"\(timelineTime(frames))\">")
            spine.append(note)
            spine += multi.sourceLines(video: video, audio: audio, pad: pad + "    ")
            if let overlay = piece.overlay, let above = resources.source(overlay.path) {
                let over = multi.time(began + piece.span.start + overlay.at)
                spine.append("\(pad)    <asset-clip ref=\"\(above.id)\" lane=\"1\" name=\"\(above.name)\" offset=\"\(over)\" start=\"\(above.time(above.origin + overlay.start))\" duration=\"\(timelineTime(timelineFrames(overlay.seconds)))\"\(above.formatAttribute) tcFormat=\"NDF\"/>")
            }
            mark(at: start)
            spine += markers
            spine.append("\(pad)</mc-clip>")
        } else if let path = piece.path, let clip = resources.source(path) {
            let start = clip.time(clip.origin + piece.span.start)
            spine.append("\(pad)<asset-clip ref=\"\(clip.id)\" name=\"\(xmlEscape(piece.label))\" offset=\"\(timelineTime(offset))\" start=\"\(start)\" duration=\"\(timelineTime(frames))\"\(clip.formatAttribute) tcFormat=\"NDF\">")
            spine.append(note)
            if let overlay = piece.overlay, let above = resources.source(overlay.path) {
                let over = clip.time(clip.origin + piece.span.start + overlay.at)
                spine.append("\(pad)    <asset-clip ref=\"\(above.id)\" lane=\"1\" name=\"\(above.name)\" offset=\"\(over)\" start=\"\(above.time(above.origin + overlay.start))\" duration=\"\(timelineTime(timelineFrames(overlay.seconds)))\"\(above.formatAttribute) tcFormat=\"NDF\"/>")
            }
            mark(at: start)
            spine += markers
            spine.append("\(pad)</asset-clip>")
        } else {
            let title = piece.kind == .missing ? "Missing: shot \(piece.label)" : piece.label
            spine.append("\(pad)<gap name=\"\(xmlEscape(title))\" offset=\"\(timelineTime(offset))\" start=\"0s\" duration=\"\(timelineTime(frames))\">")
            spine.append(note)
            mark(at: "0s")
            spine += markers
            spine.append("\(pad)</gap>")
        }
        offset += frames
    }

    var lines = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>", "<!DOCTYPE fcpxml>", "<fcpxml version=\"1.11\">", "    <resources>"]
    lines += resources.lines
    lines += ["    </resources>", "    <library>", "        <event name=\"\(xmlEscape(eventName))\">",
              "            <project name=\"\(xmlEscape(name))\">",
              "                <sequence format=\"\(timelineFormat)\" duration=\"\(timelineTime(offset))\" tcStart=\"0s\" tcFormat=\"NDF\" audioLayout=\"stereo\" audioRate=\"48k\">",
              "                    <spine>"]
    lines += spine
    lines += ["                    </spine>", "                </sequence>", "            </project>", "        </event>",
              "    </library>", "</fcpxml>"]
    return lines.joined(separator: "\n") + "\n"
}
