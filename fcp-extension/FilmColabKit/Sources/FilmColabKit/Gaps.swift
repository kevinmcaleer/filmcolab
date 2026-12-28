import Foundation

// Gaps in the footage (issue #705). The person's own AI model compares the
// plan, with the clips filed under each shot, against what was heard and
// seen in every clip, and lists what still needs filming. The kept gaps
// become pickup shots on the Shoot page.

/// The clips filed under one shot, by name, for the gap check.
public struct ShotClips: Encodable, Equatable, Sendable {
    public let cardID: Int
    public let clips: [String]

    public init(cardID: Int, clips: [String]) {
        self.cardID = cardID
        self.clips = clips
    }

    enum CodingKeys: String, CodingKey {
        case clips
        case cardID = "card_id"
    }
}

/// Every shot that has footage, with its clips' names in the order listed.
public func shotClips(of sort: FootageSort) -> [ShotClips] {
    var order: [Int] = []
    var names: [Int: [String]] = [:]
    for scene in sort.scenes {
        for row in scene.clips {
            for shot in row.shots {
                if names[shot.id] == nil { order.append(shot.id) }
                if names[shot.id]?.contains(row.clip.clipName) != true {
                    names[shot.id, default: []].append(row.clip.clipName)
                }
            }
        }
    }
    return order.map { ShotClips(cardID: $0, clips: names[$0] ?? []) }
}

/// Something the video still needs filmed.
public struct FootageGap: Codable, Equatable, Identifiable, Sendable {
    /// not_shown, story, cutaway or missing
    public let kind: String
    public let sceneID: Int
    /// The shot it should follow; nil to open the scene
    public let afterShotID: Int?
    public let title: String
    public let direction: String
    public let why: String

    public var id: String { "\(sceneID)/\(afterShotID ?? 0)/\(title)" }

    public init(kind: String, sceneID: Int, afterShotID: Int?, title: String, direction: String, why: String) {
        self.kind = kind
        self.sceneID = sceneID
        self.afterShotID = afterShotID
        self.title = title
        self.direction = direction
        self.why = why
    }

    enum CodingKeys: String, CodingKey {
        case kind, title, direction, why
        case sceneID = "scene_id"
        case afterShotID = "after_shot_id"
    }

    /// What kind of gap it is, in words.
    public var kindLabel: String {
        switch kind {
        case "not_shown": return "Said, not shown"
        case "story": return "Story"
        case "cutaway": return "Cutaway"
        case "missing": return "Not filmed"
        default: return "Gap"
        }
    }
}

/// The server's list of gaps.
public struct GapsReply: Decodable, Equatable, Sendable {
    public let gaps: [FootageGap]
    public let modelLabel: String?
    public let costMicrodollars: Int?

    enum CodingKeys: String, CodingKey {
        case gaps
        case modelLabel = "model_label"
        case costMicrodollars = "cost_microdollars"
    }
}

/// Where a gap goes, in words: "Opens 2 Build" or "After 2.1 Talking head".
public func gapPlace(_ gap: FootageGap, in outline: StoryboardOutline) -> String {
    let codes = shotCodes(of: outline)
    guard let sceneIndex = outline.scenes.firstIndex(where: { $0.id == gap.sceneID }) else { return "" }
    let scene = outline.scenes[sceneIndex]
    if let after = gap.afterShotID, let shot = scene.shots.first(where: { $0.id == after }) {
        return "After " + (codes[shot.id].map { "\($0) " } ?? "") + shot.title
    }
    return "Opens \(sceneIndex + 1) \(scene.title)"
}
