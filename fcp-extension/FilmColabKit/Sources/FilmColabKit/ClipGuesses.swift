import Foundation

// More ways to place a clip than the script lines it says (epic 674): the
// shot number in its name (issue 675), and what the person's own AI model
// reads it to be about (issues 676 and 677).

// MARK: Shot numbers in clip names (issue #675)

/// A shot number read from a clip's name: "3.2" is scene 3, shot 2, the way
/// the Shoot page and the breakdown sheet number shots. A name with only a
/// scene, such as "S3" or "Scene 3", has no shot.
public struct ShotCode: Equatable, Sendable {
    public let scene: Int
    public let shot: Int?

    public init(scene: Int, shot: Int? = nil) {
        self.scene = scene
        self.shot = shot
    }

    /// How the Shoot page writes it: "3.2", or "3" for a scene.
    public var text: String { shot.map { "\(scene).\($0)" } ?? "\(scene)" }
}

private func shotCodePattern(_ pattern: String) -> NSRegularExpression {
    // The patterns are fixed text, so they always compile
    try! NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
}

/// Before and after a code: not a letter or digit, so "C0012" or "IMG_1234"
/// never read as one. An underscore or space is a separator like any other.
private let codeStart = "(?<![A-Za-z0-9])"
private let codeEnd = "(?![A-Za-z0-9])"

private let shotCodePatterns: [(NSRegularExpression, Bool)] = [
    // Scene 3 Shot 2, Sc3 Sh2, S03_02, S3-2, S3.2, S3 Shot 2. A lone S sits
    // right against its number, so "Kev's 3 cameras" is not scene 3
    (shotCodePattern(codeStart + "(?:scene[ _-]*|sc[ _-]*|s)0*([0-9]{1,3})[ _.-]*(?:shot|sh|s)?[ _-]*0*([0-9]{1,3})" + codeEnd), true),
    // A bare 3.2 or 3-2: not part of a date or a longer number like 2026-12-18 or 1.2.3
    (shotCodePattern("(?<![A-Za-z0-9.-])0*([0-9]{1,2})[.-]0*([0-9]{1,2})(?![A-Za-z0-9.-])"), true),
    // Scene 3, Sc3, S3 on its own
    (shotCodePattern(codeStart + "(?:scene[ _-]*|sc[ _-]*|s)0*([0-9]{1,3})" + codeEnd), false),
]

/// The shot number in a clip's name, if it holds one. The file extension is
/// ignored. Numbers start at 1.
public func shotCode(inClipName name: String) -> ShotCode? {
    var base = name
    if let dot = base.lastIndex(of: "."), base.distance(from: dot, to: base.endIndex) <= 5,
       base[base.index(after: dot)...].first?.isLetter == true,
       base[base.index(after: dot)...].allSatisfy({ $0.isLetter || $0.isNumber }) {
        base = String(base[..<dot])
    }
    let range = NSRange(base.startIndex..., in: base)
    for (pattern, hasShot) in shotCodePatterns {
        guard let found = pattern.firstMatch(in: base, range: range),
              let sceneRange = Range(found.range(at: 1), in: base),
              let scene = Int(base[sceneRange]), scene > 0 else { continue }
        if hasShot {
            guard let shotRange = Range(found.range(at: 2), in: base),
                  let shot = Int(base[shotRange]), shot > 0 else { continue }
            return ShotCode(scene: scene, shot: shot)
        }
        return ShotCode(scene: scene)
    }
    return nil
}

/// Where a shot number puts a clip in this project, or nil when the project
/// has no such scene. A shot number past the scene's last shot files the
/// clip under the scene alone.
public func assignment(for code: ShotCode, in outline: StoryboardOutline) -> ClipAssignment? {
    guard code.scene <= outline.scenes.count else { return nil }
    let scene = outline.scenes[code.scene - 1]
    guard let shot = code.shot, shot <= scene.shots.count else { return ClipAssignment(sceneID: scene.id) }
    return ClipAssignment(sceneID: scene.id, shotID: scene.shots[shot - 1].id)
}

/// The shot number of each shot as the Shoot page writes it, by shot id.
public func shotCodes(of outline: StoryboardOutline) -> [Int: String] {
    var codes: [Int: String] = [:]
    for (sceneIndex, scene) in outline.scenes.enumerated() {
        for (shotIndex, shot) in scene.shots.enumerated() {
            codes[shot.id] = ShotCode(scene: sceneIndex + 1, shot: shotIndex + 1).text
        }
    }
    return codes
}

// MARK: Guesses

/// Who placed a clip that no script line placed.
public enum ClipGuessSource: String, Codable, Equatable, Sendable {
    /// The shot number in its name
    case name
    /// The person's AI model, from what is said in it
    case stanley
    /// The slate said at its start: "scene three, take two" (issue #617)
    case slate
    /// What this Mac saw in its pictures, with no AI model connected (issue #678)
    case pictures
}

/// A clip placed by something other than its words or a hand.
public struct ClipGuess: Equatable, Sendable {
    public let assignment: ClipAssignment
    public let source: ClipGuessSource

    public init(assignment: ClipAssignment, source: ClipGuessSource) {
        self.assignment = assignment
        self.source = source
    }
}

/// What the person's AI model made of a clip (issues #676 and #677): what
/// happens in it, and where it seems to belong. Kept with the project's
/// footage on the Mac.
public struct ClipBrief: Codable, Equatable, Sendable {
    public let summary: String
    public let sceneID: Int?
    public let shotID: Int?
    /// 0 to 1: how sure the model is of the scene
    public let confidence: Double
    public let reason: String
    /// Made on this Mac from picture labels, not by the person's AI model
    /// (issue #678). Nil in a brief kept before there were any.
    public let onDevice: Bool?

    public init(summary: String, sceneID: Int? = nil, shotID: Int? = nil, confidence: Double = 0, reason: String = "",
                onDevice: Bool? = nil) {
        self.summary = summary
        self.sceneID = sceneID
        self.shotID = shotID
        self.confidence = confidence
        self.reason = reason
        self.onDevice = onDevice
    }

    /// A scene the model is sure enough of to file the clip there as a guess.
    public static let fileAbove = 0.5

    enum CodingKeys: String, CodingKey {
        case summary, reason, confidence
        case sceneID = "scene_id"
        case shotID = "shot_id"
        case onDevice = "on_device"
    }
}

/// The guesses for clips the script lines did not place: a shot number in
/// the name first, then the model's scene when it is sure enough. A guess for
/// a scene or shot no longer in the project is dropped.
public func clipGuesses(_ clips: [ClipMatch], outline: StoryboardOutline,
                        briefs: [String: ClipBrief] = [:]) -> [String: ClipGuess] {
    var shotScene: [Int: Int] = [:]
    for scene in outline.scenes {
        for shot in scene.shots { shotScene[shot.id] = scene.id }
    }
    let sceneIDs = Set(outline.scenes.map(\.id))
    var guesses: [String: ClipGuess] = [:]
    for clip in clips where clip.takes.isEmpty {
        if let code = shotCode(inClipName: clip.clipName), let placed = assignment(for: code, in: outline) {
            guesses[clip.path] = ClipGuess(assignment: placed, source: .name)
        } else if let brief = briefs[clip.path], let sceneID = brief.sceneID, sceneIDs.contains(sceneID),
                  brief.confidence >= ClipBrief.fileAbove {
            let shotID = brief.shotID.flatMap { shotScene[$0] == sceneID ? $0 : nil }
            guesses[clip.path] = ClipGuess(assignment: ClipAssignment(sceneID: sceneID, shotID: shotID),
                                           source: brief.onDevice == true ? .pictures : .stanley)
        }
    }
    return guesses
}

// MARK: Asking the model (issue #676)

/// One clip as the server's footage brief reads it: its name, length and
/// what is said, never the video. A silent clip can also carry a few small
/// stills from it (issue #678).
public struct ClipForBrief: Encodable, Equatable, Sendable {
    public let key: String
    public let name: String
    public let seconds: Double
    public let transcript: String
    public let frames: [BriefFrame]

    public init(key: String, name: String, seconds: Double, transcript: String, frames: [BriefFrame] = []) {
        self.key = key
        self.name = name
        self.seconds = seconds
        self.transcript = transcript
        self.frames = frames
    }

    /// The same clip with these stills.
    public func with(frames: [BriefFrame]) -> ClipForBrief {
        ClipForBrief(key: key, name: name, seconds: seconds, transcript: transcript, frames: frames)
    }

    /// The server reads at most this much of a clip's words.
    public static let maxTranscript = 4000

    /// A clip's words, trimmed for the brief: long clips keep their start and end.
    public static func from(_ transcript: Transcript) -> ClipForBrief {
        var words = transcript.words.map(\.text).joined(separator: " ")
        if words.count > maxTranscript {
            let half = maxTranscript / 2 - 2
            words = String(words.prefix(half)) + " … " + String(words.suffix(half))
        }
        return ClipForBrief(key: transcript.path, name: transcript.clipName, seconds: transcript.duration,
                            transcript: words)
    }
}

/// The server's answer for one clip.
public struct BriefAnswer: Decodable, Equatable, Sendable {
    public let key: String
    public let summary: String
    public let sceneID: Int?
    public let shotID: Int?
    public let confidence: Double
    public let reason: String

    enum CodingKeys: String, CodingKey {
        case key, summary, confidence, reason
        case sceneID = "scene_id"
        case shotID = "shot_id"
    }

    public var brief: ClipBrief {
        ClipBrief(summary: summary, sceneID: sceneID, shotID: shotID, confidence: confidence, reason: reason)
    }
}

/// The server's answer for a batch of clips.
public struct BriefReply: Decodable, Equatable, Sendable {
    public let clips: [BriefAnswer]
    public let modelLabel: String?
    public let costMicrodollars: Int?

    enum CodingKeys: String, CodingKey {
        case clips
        case modelLabel = "model_label"
        case costMicrodollars = "cost_microdollars"
    }
}

/// The clips to send, in batches the server takes in one call: at most
/// `size` clips and `pictures` stills in each.
public func briefBatches(_ clips: [ClipForBrief], size: Int = 20,
                         pictures: Int = StillsPlan.picturesPerCall) -> [[ClipForBrief]] {
    var batches: [[ClipForBrief]] = []
    var batch: [ClipForBrief] = []
    var stills = 0
    for clip in clips {
        if !batch.isEmpty && (batch.count >= size || (!clip.frames.isEmpty && stills + clip.frames.count > pictures)) {
            batches.append(batch)
            batch = []
            stills = 0
        }
        batch.append(clip)
        stills += clip.frames.count
    }
    if !batch.isEmpty { batches.append(batch) }
    return batches
}
