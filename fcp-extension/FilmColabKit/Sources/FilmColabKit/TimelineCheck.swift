import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

// Checking a timeline already started (issue #614, epic 618): each clip on
// a Final Cut project's main storyline is traced to the part of its source
// clip in use, and so to the lines, shots and scenes the Footage tab found
// there.

/// A clip on the timeline: where it sits and the part of its media in use.
public struct TimelinePiece: Equatable, Sendable {
    /// Seconds from the start of the project
    public let offset: Double
    public let duration: Double
    public let path: String
    /// The part of the media file, in seconds from its first frame
    public let source: TimeSpan

    public init(offset: Double, duration: Double, path: String, source: TimeSpan) {
        self.offset = offset
        self.duration = duration
        self.path = path
        self.source = source
    }
}

/// A clip connected above or below the main storyline, such as B-roll or music.
public struct ConnectedPiece: Equatable, Sendable {
    public let piece: TimelinePiece
    /// 1 and up above the storyline, -1 and down below it
    public let lane: Int

    public init(piece: TimelinePiece, lane: Int) {
        self.piece = piece
        self.lane = lane
    }
}

/// A Final Cut project dragged onto the panel.
public struct DroppedTimeline: Equatable, Sendable {
    public let name: String?
    public let seconds: Double
    public let pieces: [TimelinePiece]
    /// Media clips connected to the storyline's clips (issue #707)
    public let connected: [ConnectedPiece]

    public init(name: String?, seconds: Double, pieces: [TimelinePiece], connected: [ConnectedPiece] = []) {
        self.name = name
        self.seconds = seconds
        self.pieces = pieces
        self.connected = connected
    }
}

private final class TimelineReader: NSObject, XMLParserDelegate {
    struct Asset {
        var path: String?
        var start: Double
    }
    struct AngleClip {
        let offset: Double
        let start: Double?
        let duration: Double
        let ref: String
    }
    struct Item {
        let kind: String
        let offset: Double
        let start: Double?
        let duration: Double
        var ref: String?
        /// For a clip that wraps its media: where the media sits inside it
        var innerOffset: Double?
        var innerStart: Double?
        var videoAngle: String?
        var firstAngle: String?
        /// Media clips connected to it, in its own time
        var connected: [Connected] = []
    }
    struct Connected {
        let offset: Double
        let start: Double?
        let duration: Double
        let ref: String
        let lane: Int
    }

    var assets: [String: Asset] = [:]
    var angles: [String: [String: [AngleClip]]] = [:]
    var projectName: String?
    var sequenceStart = 0.0
    var sequenceSeconds: Double?
    var items: [Item] = []

    private var stack: [String] = []
    private var assetID: String?
    private var mediaID: String?
    private var angleID: String?
    private var angleDepth = 0
    private var foundSequence = false
    private var spineDepth: Int?
    private var open: Item?

    private func seconds(_ value: String?) -> Double? {
        value.flatMap(fcpxmlSeconds)
    }

    private func path(_ source: String?) -> String? {
        guard let source, let url = URL(string: source), url.isFileURL else { return nil }
        return url.path
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
                attributes: [String: String] = [:]) {
        stack.append(name)
        let depth = stack.count
        switch name {
        case "asset":
            if let id = attributes["id"] {
                assetID = id
                assets[id] = Asset(path: path(attributes["src"]), start: seconds(attributes["start"]) ?? 0)
            }
        case "media-rep":
            if let id = assetID, assets[id]?.path == nil, let found = path(attributes["src"]) {
                assets[id]?.path = found
            }
        case "media":
            mediaID = attributes["id"]
        case "mc-angle":
            angleID = attributes["angleID"]
            angleDepth = depth
        case "project":
            if projectName == nil { projectName = attributes["name"] }
        case "sequence":
            // The project's own sequence, not one inside a compound clip in the resources
            if mediaID == nil, !foundSequence {
                foundSequence = true
                sequenceStart = seconds(attributes["tcStart"]) ?? 0
                sequenceSeconds = seconds(attributes["duration"])
            }
        case "spine":
            if foundSequence, spineDepth == nil, mediaID == nil, depth >= 2, stack[depth - 2] == "sequence" {
                spineDepth = depth
            }
        default:
            break
        }

        // A clip on one angle of a multicam clip
        if let media = mediaID, let angle = angleID, depth == angleDepth + 1, let ref = attributes["ref"],
           let length = seconds(attributes["duration"]) {
            angles[media, default: [:]][angle, default: []].append(
                AngleClip(offset: seconds(attributes["offset"]) ?? 0, start: seconds(attributes["start"]),
                          duration: length, ref: ref))
        }

        guard let spineDepth else { return }
        if depth == spineDepth + 1 {
            // Something on the main storyline
            guard ["asset-clip", "clip", "mc-clip", "sync-clip"].contains(name),
                  let length = seconds(attributes["duration"]) else { return }
            open = Item(kind: name, offset: seconds(attributes["offset"]) ?? 0, start: seconds(attributes["start"]),
                        duration: length, ref: name == "clip" || name == "sync-clip" ? nil : attributes["ref"])
        } else if depth == spineDepth + 2, var item = open, let lane = attributes["lane"].flatMap({ Int($0) }),
                  name == "asset-clip", let ref = attributes["ref"], let length = seconds(attributes["duration"]) {
            item.connected.append(Connected(offset: seconds(attributes["offset"]) ?? 0, start: seconds(attributes["start"]),
                                            duration: length, ref: ref, lane: lane))
            open = item
        } else if depth > spineDepth + 1, var item = open, attributes["lane"] == nil {
            if name == "mc-source", item.kind == "mc-clip", let angle = attributes["angleID"] {
                let enabled = attributes["srcEnable"] ?? "all"
                if item.firstAngle == nil { item.firstAngle = angle }
                if item.videoAngle == nil, enabled == "all" || enabled == "video" { item.videoAngle = angle }
                open = item
            } else if item.ref == nil, item.kind == "clip" || item.kind == "sync-clip",
                      ["video", "audio", "asset-clip"].contains(name), let ref = attributes["ref"] {
                item.ref = ref
                item.innerOffset = seconds(attributes["offset"]) ?? 0
                item.innerStart = seconds(attributes["start"])
                open = item
            }
        }
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        let depth = stack.count
        if let spineDepth {
            if depth == spineDepth + 1, let item = open {
                items.append(item)
                open = nil
            } else if depth == spineDepth {
                // The main storyline is over; later spines are something else
                self.spineDepth = -1000
            }
        }
        switch name {
        case "asset": assetID = nil
        case "media": mediaID = nil
        case "mc-angle": angleID = nil
        default: break
        }
        stack.removeLast()
    }
}

/// Reads a project out of FCPXML dragged from Final Cut: the clips on its
/// main storyline, each with the stretch of its media file in use. A
/// multicam clip is traced through the angle that is seen. Nil when the
/// FCPXML holds no project. Media clips connected to the storyline are kept
/// apart (`connected`); titles, effects and gaps are left out.
public func droppedTimeline(fromFCPXML text: String) -> DroppedTimeline? {
    let reader = TimelineReader()
    let parser = XMLParser(data: Data(text.utf8))
    parser.delegate = reader
    parser.parse()
    guard reader.projectName != nil || !reader.items.isEmpty else { return nil }

    var pieces: [TimelinePiece] = []
    var connected: [ConnectedPiece] = []
    var end = 0.0
    for item in reader.items {
        let offset = max(0, item.offset - reader.sequenceStart)
        end = max(end, offset + item.duration)
        for clip in item.connected {
            guard let asset = reader.assets[clip.ref], let path = asset.path else { continue }
            let inSource = max(0, (clip.start ?? asset.start) - asset.start)
            let at = offset + clip.offset - (item.start ?? 0)
            connected.append(ConnectedPiece(
                piece: TimelinePiece(offset: max(0, at), duration: clip.duration, path: path,
                                     source: TimeSpan(start: inSource, end: inSource + clip.duration)),
                lane: clip.lane))
        }
        if item.kind == "mc-clip" {
            guard let media = item.ref, let angle = item.videoAngle ?? item.firstAngle,
                  let clips = reader.angles[media]?[angle] else { continue }
            let from = item.start ?? 0
            let to = from + item.duration
            for clip in clips {
                let begins = max(clip.offset, from), stops = min(clip.offset + clip.duration, to)
                guard stops > begins, let asset = reader.assets[clip.ref], let path = asset.path else { continue }
                let inSource = (clip.start ?? asset.start) - asset.start + (begins - clip.offset)
                pieces.append(TimelinePiece(offset: offset + (begins - from), duration: stops - begins, path: path,
                                            source: TimeSpan(start: max(0, inSource), end: max(0, inSource) + stops - begins)))
            }
            continue
        }
        guard let ref = item.ref, let asset = reader.assets[ref], let path = asset.path else { continue }
        var inSource: Double
        if let innerOffset = item.innerOffset {
            // The clip plays its own time from `start`; its media sits in that time at `innerOffset`
            inSource = (item.start ?? innerOffset) - innerOffset + (item.innerStart ?? asset.start) - asset.start
        } else {
            inSource = (item.start ?? asset.start) - asset.start
        }
        inSource = max(0, inSource)
        pieces.append(TimelinePiece(offset: offset, duration: item.duration, path: path,
                                    source: TimeSpan(start: inSource, end: inSource + item.duration)))
    }
    pieces.sort { $0.offset < $1.offset }
    connected.sort { $0.piece.offset < $1.piece.offset }
    return DroppedTimeline(name: reader.projectName, seconds: reader.sequenceSeconds ?? end, pieces: pieces,
                           connected: connected)
}

// MARK: The check

/// Something still in the timeline that the Footage tab would have left out.
public enum LeftoverKind: String, Equatable, Sendable {
    /// A line that is already in the cut
    case repeated
    case falseStart
    case silence
    case slate
}

public struct TimelineLeftover: Equatable, Sendable, Identifiable {
    public let kind: LeftoverKind
    /// Seconds from the start of the project
    public let at: Double
    public let seconds: Double
    public let line: String?

    public var id: String { "\(kind.rawValue)-\(at)" }
}

/// A line of the script and where the cut has it.
public struct CutLine: Equatable, Sendable, Identifiable {
    public let sceneID: Int
    public let shotID: Int
    public let lineIndex: Int
    public let text: String
    /// Seconds from the start of the project, once for each time it is in the cut
    public let times: [Double]

    public var id: String { lineKey(shotID: shotID, lineIndex: lineIndex) }
}

/// How long a scene runs in the cut, against its plan.
public struct SceneLength: Equatable, Sendable, Identifiable {
    public let sceneID: Int
    public let title: String
    public let seconds: Double
    public let planned: Int

    public var id: Int { sceneID }
}

/// What a timeline has of the story.
public struct TimelineCheck: Equatable, Sendable {
    public let name: String?
    public let seconds: Double
    public let targetSeconds: Int?
    public let pieceCount: Int
    /// Clips traced to a scene
    public let tracedCount: Int
    /// Time on the timeline from clips the Footage tab could not place
    public let unknownSeconds: Double
    /// Where each shot first appears, for following the real cut (issue #390)
    public let shotStarts: [Int: Double]
    public let scenes: [SceneLength]
    public let missingLines: [CutLine]
    public let repeatedLines: [CutLine]
    public let leftovers: [TimelineLeftover]
}

/// Traces a timeline's clips to the story. A line is in the cut when at
/// least half of one of its takes is; a shot starts where its first take
/// (or a clip filed under it) does; a silence counts as a leftover from
/// `longSilence` seconds.
public func checkTimeline(_ timeline: DroppedTimeline, outline: StoryboardOutline, plan: TrimPlan,
                          assignments: [String: ClipAssignment] = [:], targetSeconds: Int? = nil,
                          longSilence: Double = 2, matcher: FootageMatcher = FootageMatcher()) -> TimelineCheck {
    var sceneOfShot: [Int: Int] = [:]
    for scene in outline.scenes {
        for shot in scene.shots { sceneOfShot[shot.id] = scene.id }
    }
    let sceneIDs = Set(outline.scenes.map(\.id))
    var lineTimes: [String: [Double]] = [:]
    var shotStarts: [Int: Double] = [:]
    var sceneSeconds: [Int: Double] = [:]
    var leftovers: [TimelineLeftover] = []
    var unknown = 0.0
    var traced = 0

    for piece in timeline.pieces {
        var shotOverlap: [Int: Double] = [:]
        for mark in plan.marks(of: piece.path) {
            let overlap = min(mark.span.end, piece.source.end) - max(mark.span.start, piece.source.start)
            guard overlap > 0, mark.span.length > 0 else { continue }
            let at = piece.offset + max(0, mark.span.start - piece.source.start)
            let most = overlap >= mark.span.length * 0.5
            switch mark.kind {
            case .keeper, .repeated:
                guard let shotID = mark.shotID, let lineIndex = mark.lineIndex, sceneOfShot[shotID] != nil else { continue }
                shotOverlap[shotID, default: 0] += overlap
                guard most else { continue }
                lineTimes[lineKey(shotID: shotID, lineIndex: lineIndex), default: []].append(at)
                shotStarts[shotID] = min(shotStarts[shotID] ?? at, at)
            case .falseStart:
                if most, overlap >= 0.5 {
                    leftovers.append(TimelineLeftover(kind: .falseStart, at: at, seconds: overlap, line: mark.line))
                }
            case .silence:
                if overlap >= longSilence {
                    leftovers.append(TimelineLeftover(kind: .silence, at: at, seconds: overlap, line: nil))
                }
            case .slate:
                if most {
                    leftovers.append(TimelineLeftover(kind: .slate, at: at, seconds: overlap, line: mark.line))
                }
            case .offScript:
                break
            }
        }
        var sceneID: Int?
        var best = 0.0
        for (shotID, overlap) in shotOverlap where overlap > best || (overlap == best && shotID < (sceneID ?? Int.max)) {
            best = overlap
            sceneID = sceneOfShot[shotID]
        }
        if sceneID == nil, let filed = assignments[piece.path], sceneIDs.contains(filed.sceneID) {
            sceneID = filed.sceneID
            if let shotID = filed.shotID, sceneOfShot[shotID] != nil {
                shotStarts[shotID] = min(shotStarts[shotID] ?? piece.offset, piece.offset)
            }
        }
        if let sceneID {
            sceneSeconds[sceneID, default: 0] += piece.duration
            traced += 1
        } else {
            unknown += piece.duration
        }
    }

    var missing: [CutLine] = []
    var repeated: [CutLine] = []
    for line in scriptLines(of: outline) where matcher.counts(line) {
        let times = (lineTimes[lineKey(shotID: line.shotID, lineIndex: line.index)] ?? []).sorted()
        let found = CutLine(sceneID: line.sceneID, shotID: line.shotID, lineIndex: line.index, text: line.text,
                            times: times)
        if times.isEmpty {
            missing.append(found)
        } else if times.count > 1 {
            repeated.append(found)
            for again in times.dropFirst() {
                leftovers.append(TimelineLeftover(kind: .repeated, at: again, seconds: 0, line: line.text))
            }
        }
    }
    leftovers.sort { $0.at < $1.at }

    var scenes: [SceneLength] = []
    for scene in outline.scenes {
        scenes.append(SceneLength(sceneID: scene.id, title: numberedTitle(of: scene, in: outline),
                                  seconds: sceneSeconds[scene.id] ?? 0, planned: scene.seconds))
    }
    return TimelineCheck(name: timeline.name, seconds: timeline.seconds, targetSeconds: targetSeconds,
                         pieceCount: timeline.pieces.count, tracedCount: traced, unknownSeconds: unknown,
                         shotStarts: shotStarts, scenes: scenes, missingLines: missing, repeatedLines: repeated,
                         leftovers: leftovers)
}

/// Which shot starts to send for following the real cut. A start someone
/// tapped by hand is kept: only a shot with no start yet, or one whose
/// start is still the one the panel last sent (`sent`), is set.
public func startsToPin(found: [Int: Double], existing: [Int: Double], sent: [Int: Double]) -> [Int: Double] {
    var pins: [Int: Double] = [:]
    for (shotID, start) in found {
        if let current = existing[shotID] {
            guard let mine = sent[shotID], abs(mine - current) < 0.05 else { continue }
            if abs(current - start) < 0.05 { continue }
        }
        pins[shotID] = (start * 100).rounded() / 100
    }
    return pins
}
