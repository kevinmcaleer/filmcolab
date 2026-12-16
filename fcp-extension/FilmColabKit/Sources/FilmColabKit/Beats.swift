import Foundation

// Story beats in the Footage tab (epic 618): while sorting footage, the
// question about the story is whether there is footage to tell it with.

/// How much footage a beat's scene has.
public enum BeatFootage: String, Equatable, Sendable {
    /// A take is marked to keep, or clips are filed under a scene nothing is said in
    case kept
    /// Clips are filed under the scene, but none of its lines has a keeper
    case unkept
    case none
}

/// One beat of the story and the footage for it.
public struct BeatStatus: Equatable, Sendable, Identifiable {
    public let name: String
    public let sceneID: Int
    public let clipCount: Int
    public let keeperSeconds: Double
    public let footage: BeatFootage

    public init(name: String, sceneID: Int, clipCount: Int, keeperSeconds: Double, footage: BeatFootage) {
        self.name = name
        self.sceneID = sceneID
        self.clipCount = clipCount
        self.keeperSeconds = keeperSeconds
        self.footage = footage
    }

    public var id: String { "\(sceneID)-\(name)" }
}

/// The footage a scene has, in a beat's terms.
public func beatFootage(of item: SceneFootage, plan: TrimPlan?) -> (BeatFootage, Double) {
    var shotIDs: Set<Int> = []
    for shot in item.scene.shots { shotIDs.insert(shot.id) }
    let kept = plan?.keeperSeconds(ofShots: shotIDs) ?? 0
    if kept > 0 { return (.kept, kept) }
    if item.clips.isEmpty { return (.none, 0) }
    // With no lines to say, a filed clip is all the footage there can be
    return (item.hasLines ? .unkept : .kept, 0)
}

/// Every beat of the script in order, with its scene's footage.
public func beatStatuses(sort: FootageSort, plan: TrimPlan?) -> [BeatStatus] {
    var statuses: [BeatStatus] = []
    for item in sort.scenes {
        let beats = item.scene.beats ?? []
        guard !beats.isEmpty else { continue }
        let (footage, kept) = beatFootage(of: item, plan: plan)
        for name in beats {
            statuses.append(BeatStatus(name: name, sceneID: item.scene.id, clipCount: item.clips.count,
                                       keeperSeconds: kept, footage: footage))
        }
    }
    return statuses
}

/// "Hook, Stakes and Payoff"
func listed(_ names: [String], joiner: String = "and") -> String {
    guard names.count > 1, let last = names.last else { return names.first ?? "" }
    return names.dropLast().joined(separator: ", ") + " \(joiner) " + last
}

/// One line on what the story still needs, or nil when every beat has footage.
public func missingBeatsLine(_ statuses: [BeatStatus]) -> String? {
    var missing: [String] = []
    var unkept: [String] = []
    for status in statuses {
        if status.footage == .none { missing.append(status.name) }
        if status.footage == .unkept { unkept.append(status.name) }
    }
    if !missing.isEmpty {
        var line = "Nothing filmed for \(listed(missing, joiner: "or")) yet."
        if let last = statuses.last, last.footage == .none {
            line += " Without \(last.name) the video has no ending: film it, or file a clip under it."
        } else {
            line += " Film \(missing.count == 1 ? "it" : "them"), or file a clip under \(missing.count == 1 ? "its scene" : "their scenes")."
        }
        return line
    }
    if !unkept.isEmpty {
        return "\(listed(unkept)) \(unkept.count == 1 ? "has" : "have") clips but no take of the lines to keep yet."
    }
    return nil
}

/// "3 of 5 beats have footage"
public func beatsSummary(_ statuses: [BeatStatus]) -> String {
    var with = 0
    for status in statuses where status.footage != .none { with += 1 }
    if with == statuses.count { return statuses.count == 1 ? "The beat has footage" : "All \(statuses.count) beats have footage" }
    return "\(with) of \(statuses.count) beats have footage"
}
