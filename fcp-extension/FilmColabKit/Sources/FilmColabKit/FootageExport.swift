import Foundation

// Sending what the Footage tab worked out back to Final Cut (issues #608
// and #610, epic 618): keepers as Favourites, false starts, repeats and
// silence as Rejected, and a keyword per scene.

/// A keyword over part of a clip.
public struct ClipKeyword: Equatable, Sendable {
    public let value: String
    public let span: TimeSpan

    public init(value: String, span: TimeSpan) {
        self.value = value
        self.span = span
    }
}

/// A clip with everything to write onto it.
public struct MarkedClip: Equatable, Sendable {
    public let record: Transcript
    public let marks: [TrimMark]
    public let keywords: [ClipKeyword]
    /// Goes in Final Cut's Scene field
    public let scene: String?
    /// Goes in Final Cut's Notes field: the clip's one-line summary (issue #677)
    public let note: String?
    /// Goes in Final Cut's Camera Angle field, for a clip that is one of a
    /// group of angles (issue #612)
    public let angle: String?
    /// Goes in Final Cut's Camera Name field
    public let cameraName: String?

    public init(record: Transcript, marks: [TrimMark] = [], keywords: [ClipKeyword] = [], scene: String? = nil,
                note: String? = nil, angle: String? = nil, cameraName: String? = nil) {
        self.record = record
        self.marks = marks
        self.keywords = keywords
        self.scene = scene
        self.note = note
        self.angle = angle
        self.cameraName = cameraName
    }
}

/// Gathers each sorted clip's marks and scene keywords. A clip filed by
/// hand gets its scene's keyword over all of it; otherwise the keyword
/// covers from its first take of the scene to its last. Clips that recorded
/// one moment on different cameras (`groups`) each get their camera's angle
/// name and share a keyword, so the group is easy to select in Final Cut.
public func markedClips(sort: FootageSort, plan: TrimPlan?, records: [Transcript],
                        outline: StoryboardOutline, notes: [String: String] = [:],
                        groups: [AngleGroup] = [], names: AngleNames = AngleNames()) -> [MarkedClip] {
    let byPath = Dictionary(records.map { ($0.path, $0) }, uniquingKeysWith: { _, last in last })
    var keywords: [String: [ClipKeyword]] = [:]
    var scenes: [String: String] = [:]
    var order: [String] = []
    for item in sort.scenes {
        let title = numberedTitle(of: item.scene, in: outline)
        for row in item.clips {
            guard let record = byPath[row.clip.path] else { continue }
            if keywords[record.path] == nil { order.append(record.path) }
            let mine = row.clip.takes.filter { $0.sceneID == item.scene.id }
            let span: TimeSpan
            if row.byHand || mine.isEmpty {
                span = TimeSpan(start: 0, end: record.duration)
            } else {
                span = TimeSpan(start: mine.map(\.take.start).min() ?? 0, end: mine.map(\.take.end).max() ?? record.duration)
            }
            keywords[record.path, default: []].append(ClipKeyword(value: title, span: span))
            if scenes[record.path] == nil { scenes[record.path] = title }
        }
    }
    // Unsorted clips still carry their silences
    for clip in sort.unsorted where byPath[clip.path] != nil {
        order.append(clip.path)
    }
    var angles: [String: String] = [:]
    let groupScenes = angleGroupScenes(groups, sort: sort, outline: outline)
    for group in groups {
        let keyword = "Angles: \(angleGroupName(of: group, scene: groupScenes[group.id]))"
        for angle in multicamAngles(of: group, names: names) {
            for member in angle.members {
                guard let record = byPath[member.path], keywords[member.path] != nil || order.contains(member.path) else {
                    continue
                }
                angles[member.path] = angle.name
                keywords[member.path, default: []].append(
                    ClipKeyword(value: keyword, span: TimeSpan(start: 0, end: record.duration)))
            }
        }
    }
    return order.compactMap { path -> MarkedClip? in
        guard let record = byPath[path] else { return nil }
        let note = notes[path].flatMap { $0.isEmpty ? nil : $0 }
        let angle = angles[path]
        return MarkedClip(record: record, marks: plan?.marks(of: path) ?? [], keywords: keywords[path] ?? [],
                          scene: scenes[path], note: note, angle: angle,
                          cameraName: angle == nil ? nil : record.camera)
    }
}

/// An FCPXML event holding the clips with their ratings and keywords. Final
/// Cut matches the clips to the ones it has by their media files; times are
/// counted from each clip's own timecode start and rounded to its frames.
public func footageFCPXML(eventName: String, clips: [MarkedClip]) -> String {
    var formats: [String: String] = [:]
    var formatLines: [String] = []
    var assetLines: [String] = []
    var clipLines: [String] = []
    for (index, clip) in clips.enumerated() {
        let record = clip.record
        let fps = (record.frameRate ?? 0) > 0 ? record.frameRate ?? 25 : 25
        let (frameNumerator, timescale) = frameDuration(for: fps)
        func time(_ seconds: Double) -> String {
            let frames = Int((max(seconds, 0) * fps).rounded())
            return frames == 0 ? "0s" : "\(frames * frameNumerator)/\(timescale)s"
        }
        let origin = record.sourceStart ?? 0
        let hasVideo = record.width != nil && record.height != nil
        var formatAttribute = ""
        if let width = record.width, let height = record.height {
            let key = "\(frameNumerator)/\(timescale)-\(width)x\(height)"
            if formats[key] == nil {
                formats[key] = "f\(formats.count + 1)"
                formatLines.append("        <format id=\"\(formats[key] ?? "")\" frameDuration=\"\(frameNumerator)/\(timescale)s\" width=\"\(width)\" height=\"\(height)\"/>")
            }
            formatAttribute = " format=\"\(formats[key] ?? "")\""
        }
        let name = xmlEscape(record.clipName)
        let source = xmlEscape(URL(fileURLWithPath: record.path).absoluteString)
        let id = "a\(index + 1)"
        assetLines.append("        <asset id=\"\(id)\" name=\"\(name)\" start=\"\(time(origin))\" duration=\"\(time(record.duration))\" hasVideo=\"\(hasVideo ? 1 : 0)\" hasAudio=\"1\"\(formatAttribute) audioSources=\"1\" audioChannels=\"2\">")
        assetLines.append("            <media-rep kind=\"original-media\" src=\"\(source)\"/>")
        assetLines.append("        </asset>")

        // Ratings and keywords in the order they fall in the clip
        var items: [(Double, String)] = []
        for mark in clip.marks {
            let rating: String
            if mark.kind == .keeper {
                rating = "favorite"
            } else if mark.kind.isRejected {
                rating = "reject"
            } else {
                continue
            }
            let start = min(max(mark.span.start, 0), record.duration)
            let end = min(max(mark.span.end, start), record.duration)
            guard end - start > 0 else { continue }
            let note = mark.kind == .keeper ? "" : " note=\"\(xmlEscape(noteText(for: mark.kind)))\""
            items.append((start, "            <rating start=\"\(time(origin + start))\" duration=\"\(time(end - start))\" value=\"\(rating)\"\(note)/>"))
        }
        for keyword in clip.keywords {
            let start = min(max(keyword.span.start, 0), record.duration)
            let end = min(max(keyword.span.end, start), record.duration)
            guard end - start > 0 else { continue }
            items.append((start, "            <keyword start=\"\(time(origin + start))\" duration=\"\(time(end - start))\" value=\"\(xmlEscape(keywordText(keyword.value)))\"/>"))
        }
        clipLines.append("        <asset-clip ref=\"\(id)\" name=\"\(name)\" start=\"\(time(origin))\" duration=\"\(time(record.duration))\"\(formatAttribute) tcFormat=\"NDF\">")
        // A note comes before everything else inside the clip
        if let note = clip.note {
            clipLines.append("            <note>\(xmlEscape(note))</note>")
        }
        clipLines += items.sorted { $0.0 < $1.0 }.map { $0.1 }
        var fields: [(String, String)] = []
        if let scene = clip.scene { fields.append(("com.apple.proapps.scene", scene)) }
        if let angle = clip.angle { fields.append(("com.apple.proapps.angle", angle)) }
        if let camera = clip.cameraName, !camera.isEmpty { fields.append(("com.apple.proapps.mio.cameraName", camera)) }
        if !fields.isEmpty {
            clipLines.append("            <metadata>")
            for (key, value) in fields {
                clipLines.append("                <md key=\"\(key)\" value=\"\(xmlEscape(value))\"/>")
            }
            clipLines.append("            </metadata>")
        }
        clipLines.append("        </asset-clip>")
    }
    var lines = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>", "<!DOCTYPE fcpxml>", "<fcpxml version=\"1.11\">", "    <resources>"]
    lines += formatLines + assetLines
    lines += ["    </resources>", "    <event name=\"\(xmlEscape(eventName))\">"]
    lines += clipLines
    lines += ["    </event>", "</fcpxml>"]
    return lines.joined(separator: "\n") + "\n"
}

/// What a rejected range says about itself in Final Cut's list view.
func noteText(for kind: TrimKind) -> String {
    switch kind {
    case .falseStart: return "False start"
    case .repeated: return "Repeat"
    case .silence: return "Silence"
    case .keeper: return "Keeper"
    case .offScript: return "Off script"
    case .slate: return "Slate"
    }
}

/// Final Cut reads a comma in a keyword as the end of one keyword and the
/// start of the next, so a name with a comma is written without it.
func keywordText(_ value: String) -> String {
    var words: [String] = []
    for part in value.components(separatedBy: ",") {
        let trimmed = part.trimmingCharacters(in: .whitespaces)
        if !trimmed.isEmpty { words.append(trimmed) }
    }
    return words.joined(separator: " ")
}
