import Foundation

// Multicam (issue #612, epic 618): a group of angles as something Final Cut
// can cut between. Each camera gets its angle name; the panel writes the
// multicam clip itself, with every angle placed by how far apart they started.

/// What each camera's angle is called. A name can be changed in the panel.
public struct AngleNames: Codable, Equatable, Sendable {
    public private(set) var custom: [String: String]

    public init(custom: [String: String] = [:]) {
        self.custom = custom
    }

    public func name(of role: CameraRole) -> String {
        let typed = (custom[role.rawValue] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return typed.isEmpty ? role.defaultName : typed
    }

    /// An empty name, or the camera's own, goes back to the default.
    public mutating func rename(_ role: CameraRole, to name: String) {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        custom[role.rawValue] = (typed.isEmpty || typed == role.defaultName) ? nil : typed
    }
}

/// One angle of a multicam clip: a camera's clips, one after another.
public struct MulticamAngle: Equatable, Sendable {
    public let id: String
    public let name: String
    public let role: CameraRole
    public let members: [AngleMember]
}

/// A group's angles, main camera first. Two clips from one camera that
/// overlap cannot share an angle, so the second gets its own ("Insta360 2").
public func multicamAngles(of group: AngleGroup, names: AngleNames = AngleNames()) -> [MulticamAngle] {
    var angles: [MulticamAngle] = []
    for role in CameraRole.allCases.sorted(by: { $0.rank < $1.rank }) {
        let mine = group.members.filter { $0.role == role }.sorted { a, b in
            a.start != b.start ? a.start < b.start : a.path < b.path
        }
        var lanes: [[AngleMember]] = []
        for member in mine {
            var placed = false
            for index in lanes.indices {
                guard let last = lanes[index].last, last.start + last.duration <= member.start + 0.001 else { continue }
                lanes[index].append(member)
                placed = true
                break
            }
            if !placed { lanes.append([member]) }
        }
        for (index, lane) in lanes.enumerated() {
            let id = index == 0 ? "angle-\(role.rawValue)" : "angle-\(role.rawValue)-\(index + 1)"
            let name = index == 0 ? names.name(of: role) : "\(names.name(of: role)) \(index + 1)"
            angles.append(MulticamAngle(id: id, name: name, role: role, members: lane))
        }
    }
    return angles
}

/// What a group is called in Final Cut: its scene, and the lead clip to tell
/// two groups of one scene apart.
public func angleGroupName(of group: AngleGroup, scene: String? = nil) -> String {
    let lead = group.members.first?.clipName ?? "Angles"
    guard let scene, !scene.isEmpty else { return "\(lead) angles" }
    return "\(scene) (\(lead))"
}

/// The scene each group is filed under, by the group's id.
public func angleGroupScenes(_ groups: [AngleGroup], sort: FootageSort, outline: StoryboardOutline) -> [String: String] {
    var titles: [String: String] = [:]
    for group in groups {
        for member in group.members where titles[group.id] == nil {
            for item in sort.scenes where item.clips.contains(where: { $0.clip.path == member.path }) {
                titles[group.id] = numberedTitle(of: item.scene, in: outline)
                break
            }
        }
    }
    return titles
}

/// A media file as an FCPXML resource.
struct FCPSource {
    let id: String
    let name: String
    let formatAttribute: String
    let fps: Double
    let numerator: Int
    let scale: Int
    /// Where the file's own timecode starts
    let origin: Double
    let hasPicture: Bool

    /// Seconds on this file's own frames.
    func time(_ seconds: Double) -> String {
        let frames = Int((max(seconds, 0) * fps).rounded())
        return frames == 0 ? "0s" : "\(frames * numerator)/\(scale)s"
    }
}

/// A multicam clip that has been written into the resources.
struct MulticamClip {
    let id: String
    let name: String
    let fps: Double
    let numerator: Int
    let scale: Int
    /// Its length in its own frames
    let frames: Int
    let videoAngle: String
    let audioAngle: String
    /// The angle each clip is on, by path
    let angleOf: [String: String]
    /// Angles with a picture
    let pictured: Set<String>
    /// When each clip starts in the multicam clip, in seconds
    let starts: [String: Double]

    func time(frames: Int) -> String {
        frames == 0 ? "0s" : "\(frames * numerator)/\(scale)s"
    }

    func time(_ seconds: Double) -> String {
        time(frames: Int((max(seconds, 0) * fps).rounded()))
    }

    /// Which angle is seen and which is heard.
    func sourceLines(video: String, audio: String, pad: String) -> [String] {
        if video == audio { return ["\(pad)<mc-source angleID=\"\(video)\" srcEnable=\"all\"/>"] }
        return ["\(pad)<mc-source angleID=\"\(video)\" srcEnable=\"video\"/>",
                "\(pad)<mc-source angleID=\"\(audio)\" srcEnable=\"audio\"/>"]
    }
}

/// The formats, files and multicam clips an FCPXML document refers to,
/// each written once.
final class FCPResources {
    private let byPath: [String: Transcript]
    private let fallbackRate: Double
    private var formats: [String: String] = [:]
    private var sources: [String: FCPSource] = [:]
    private var multicams: [String: MulticamClip] = [:]
    private(set) var formatLines: [String] = []
    private(set) var assetLines: [String] = []
    private(set) var mediaLines: [String] = []

    init(records: [Transcript], fallbackRate: Double = 25) {
        var found: [String: Transcript] = [:]
        for record in records { found[record.path] = record }
        byPath = found
        self.fallbackRate = fallbackRate
    }

    var lines: [String] { formatLines + assetLines + mediaLines }

    func record(_ path: String) -> Transcript? { byPath[path] }

    func format(_ numerator: Int, _ scale: Int, _ width: Int, _ height: Int) -> String {
        let key = "\(numerator)/\(scale)-\(width)x\(height)"
        if let known = formats[key] { return known }
        let id = "f\(formats.count + 1)"
        formats[key] = id
        formatLines.append("        <format id=\"\(id)\" frameDuration=\"\(numerator)/\(scale)s\" width=\"\(width)\" height=\"\(height)\"/>")
        return id
    }

    func source(_ path: String) -> FCPSource? {
        if let known = sources[path] { return known }
        guard let record = byPath[path] else { return nil }
        let rate = (record.frameRate ?? 0) > 0 ? record.frameRate ?? fallbackRate : fallbackRate
        let (numerator, scale) = frameDuration(for: rate)
        var formatAttribute = ""
        if let w = record.width, let h = record.height {
            formatAttribute = " format=\"\(format(numerator, scale, w, h))\""
        }
        let hasPicture = record.width != nil && record.height != nil
        let made = FCPSource(id: "a\(sources.count + 1)", name: xmlEscape(record.clipName),
                             formatAttribute: formatAttribute, fps: rate, numerator: numerator, scale: scale,
                             origin: record.sourceStart ?? 0, hasPicture: hasPicture)
        sources[path] = made
        let url = xmlEscape(URL(fileURLWithPath: record.path).absoluteString)
        assetLines.append("        <asset id=\"\(made.id)\" name=\"\(made.name)\" start=\"\(made.time(made.origin))\" duration=\"\(made.time(record.duration))\" hasVideo=\"\(hasPicture ? 1 : 0)\" hasAudio=\"1\"\(formatAttribute) audioSources=\"1\" audioChannels=\"2\">")
        assetLines.append("            <media-rep kind=\"original-media\" src=\"\(url)\"/>")
        assetLines.append("        </asset>")
        return made
    }

    /// Writes a group as a multicam clip, once. Its size and frame rate are
    /// the lead camera's; every angle's clips sit on those frames, each
    /// played from its own first frame, so cameras at different frame rates
    /// still line up.
    func multicam(for group: AngleGroup, name: String, names: AngleNames) -> MulticamClip? {
        if let known = multicams[group.id] { return known }
        var width = 1920, height = 1080, rate = fallbackRate
        for member in group.members {
            guard let record = byPath[member.path], let w = record.width, let h = record.height else { continue }
            width = w
            height = h
            if let own = record.frameRate, own > 0 { rate = own }
            break
        }
        let (numerator, scale) = frameDuration(for: rate)
        func time(_ frames: Int) -> String {
            frames == 0 ? "0s" : "\(frames * numerator)/\(scale)s"
        }
        let formatID = format(numerator, scale, width, height)
        let pad = "                "
        var angleLines: [String] = []
        var order: [String] = []
        var angleOf: [String: String] = [:]
        var pictured = Set<String>()
        var starts: [String: Double] = [:]
        var total = 0
        for angle in multicamAngles(of: group, names: names) {
            var inner: [String] = []
            var cursor = 0
            for member in angle.members {
                guard let clip = source(member.path) else { continue }
                let start = max(cursor, Int((member.start * rate).rounded()))
                let length = max(1, Int((member.duration * rate).rounded()))
                if start > cursor {
                    inner.append("\(pad)    <gap name=\"Gap\" offset=\"\(time(cursor))\" start=\"0s\" duration=\"\(time(start - cursor))\"/>")
                }
                inner.append("\(pad)    <asset-clip ref=\"\(clip.id)\" name=\"\(clip.name)\" offset=\"\(time(start))\" start=\"\(clip.time(clip.origin))\" duration=\"\(time(length))\"\(clip.formatAttribute) tcFormat=\"NDF\"/>")
                cursor = start + length
                angleOf[member.path] = angle.id
                starts[member.path] = Double(start) / rate
                if clip.hasPicture { pictured.insert(angle.id) }
            }
            guard !inner.isEmpty else { continue }
            total = max(total, cursor)
            order.append(angle.id)
            angleLines.append("\(pad)<mc-angle name=\"\(xmlEscape(angle.name))\" angleID=\"\(angle.id)\">")
            angleLines += inner
            angleLines.append("\(pad)</mc-angle>")
        }
        guard let lead = order.first, total > 0 else { return nil }
        let id = "m\(multicams.count + 1)"
        let made = MulticamClip(id: id, name: name, fps: rate, numerator: numerator, scale: scale, frames: total,
                                videoAngle: order.first { pictured.contains($0) } ?? lead, audioAngle: lead,
                                angleOf: angleOf, pictured: pictured, starts: starts)
        multicams[group.id] = made
        mediaLines.append("        <media id=\"\(id)\" name=\"\(xmlEscape(name))\">")
        mediaLines.append("            <multicam format=\"\(formatID)\" tcStart=\"0s\" tcFormat=\"NDF\">")
        mediaLines += angleLines
        mediaLines.append("            </multicam>")
        mediaLines.append("        </media>")
        return made
    }
}

/// An FCPXML event holding one multicam clip for each group of angles. The
/// lead camera (the main one, when there is one) is the angle seen and
/// heard. Nil when no group could be written.
public func multicamFCPXML(eventName: String, groups: [AngleGroup], records: [Transcript],
                           scenes: [String: String] = [:], names: AngleNames = AngleNames()) -> String? {
    let resources = FCPResources(records: records)
    var clipLines: [String] = []
    for group in groups {
        let name = angleGroupName(of: group, scene: scenes[group.id])
        guard let made = resources.multicam(for: group, name: name, names: names) else { continue }
        clipLines.append("        <mc-clip ref=\"\(made.id)\" name=\"\(xmlEscape(name))\" start=\"0s\" duration=\"\(made.time(frames: made.frames))\">")
        clipLines += made.sourceLines(video: made.videoAngle, audio: made.audioAngle, pad: "            ")
        clipLines.append("        </mc-clip>")
    }
    guard !clipLines.isEmpty else { return nil }
    var lines = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>", "<!DOCTYPE fcpxml>", "<fcpxml version=\"1.11\">", "    <resources>"]
    lines += resources.lines
    lines += ["    </resources>", "    <event name=\"\(xmlEscape(eventName))\">"]
    lines += clipLines
    lines += ["    </event>", "</fcpxml>"]
    return lines.joined(separator: "\n") + "\n"
}
