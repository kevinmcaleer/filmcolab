import Foundation

// Silent B-roll by filming time (issue #616, epic 618): a clip with nothing
// said in it cannot be matched by its words, but when it was filmed says a
// lot. It is offered to the shot ticked as filmed just after it was
// recorded, or else to the scene whose takes it was recorded between. It
// is only ever a suggestion to accept.

/// A server time ("2026-12-20T10:31:21.250252", with or without a zone) in
/// seconds since 1970. A time with no zone is read as UTC, as the server keeps it.
public func serverSeconds(_ text: String?) -> Double? {
    guard var value = text?.trimmingCharacters(in: .whitespaces), !value.isEmpty else { return nil }
    value = value.replacingOccurrences(of: " ", with: "T")
    let clock = value.split(separator: "T", maxSplits: 1).last.map(String.init) ?? ""
    let hasZone = value.hasSuffix("Z") || clock.contains("+") || clock.contains("-")
    if !hasZone { value += "Z" }
    let formatter = ISO8601DateFormatter()
    for options: ISO8601DateFormatter.Options in [[.withInternetDateTime, .withFractionalSeconds], [.withInternetDateTime]] {
        formatter.formatOptions = options
        if let date = formatter.date(from: value) { return date.timeIntervalSince1970 }
    }
    // More fraction digits than the formatter reads: drop them
    if let dot = value.firstIndex(of: "."),
       let zone = value[dot...].firstIndex(where: { $0 == "Z" || $0 == "+" || $0 == "-" }) {
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: String(value[..<dot]) + String(value[zone...]))?.timeIntervalSince1970
    }
    return nil
}

/// Why a silent clip is offered to a scene.
public enum TimeReason: Equatable, Sendable {
    /// The shot was ticked as filmed this many seconds after the clip ended
    case tickedAfter(seconds: Double)
    /// Recorded between takes of this scene
    case betweenTakes
}

/// Where a clip with nothing said in it seems to belong, by when it was filmed.
public struct TimeSuggestion: Equatable, Sendable {
    public let sceneID: Int
    public let shotID: Int?
    public let reason: TimeReason

    public init(sceneID: Int, shotID: Int? = nil, reason: TimeReason) {
        self.sceneID = sceneID
        self.shotID = shotID
        self.reason = reason
    }

    public var assignment: ClipAssignment { ClipAssignment(sceneID: sceneID, shotID: shotID) }
}

/// A suggestion for each clip that is still unsorted, says fewer than
/// `fewWords` words and has a filming time. A tick counts when it came
/// after the clip started and within `window` seconds of its end; the
/// first such tick wins, so every clip filmed since the tick before it is
/// offered to the same shot.
public func suggestByFilmingTime(sort: FootageSort, records: [Transcript], outline: StoryboardOutline,
                                 fewWords: Int = 3, window: Double = 1800) -> [String: TimeSuggestion] {
    var wordCounts: [String: Int] = [:]
    for record in records { wordCounts[record.path] = record.words.count }

    // When each shot was ticked, soonest first
    var ticks: [(at: Double, sceneID: Int, shotID: Int)] = []
    for scene in outline.scenes {
        for shot in scene.shots where shot.takesTime {
            if let at = serverSeconds(shot.filmedAt) { ticks.append((at, scene.id, shot.id)) }
        }
    }
    ticks.sort { $0.at != $1.at ? $0.at < $1.at : $0.shotID < $1.shotID }

    // When each scene's own clips were filmed
    var placed: [(at: Double, sceneID: Int)] = []
    for item in sort.scenes {
        for row in item.clips {
            if let at = row.clip.recordedAt { placed.append((at, item.scene.id)) }
        }
    }
    placed.sort { $0.at < $1.at }

    var suggestions: [String: TimeSuggestion] = [:]
    for clip in sort.unsorted {
        guard let began = clip.recordedAt, (wordCounts[clip.path] ?? 0) < fewWords else { continue }
        let ended = began + clip.duration
        if let tick = ticks.first(where: { $0.at >= began && $0.at <= ended + window }) {
            suggestions[clip.path] = TimeSuggestion(sceneID: tick.sceneID, shotID: tick.shotID,
                                                    reason: .tickedAfter(seconds: max(0, tick.at - ended)))
            continue
        }
        let before = placed.last { $0.at < began }
        let after = placed.first { $0.at > began }
        if let before, let after, before.sceneID == after.sceneID {
            suggestions[clip.path] = TimeSuggestion(sceneID: before.sceneID, reason: .betweenTakes)
        }
    }
    return suggestions
}
