import Foundation

// The Footage tab's summary as numbers (issue #615, epic 618), sent to
// FilmColab so the Edit page can show it on any device. No media and no
// words of the transcript leave the Mac here.

/// How much of a shot the footage has.
public enum ShotCoverage: String, Codable, Equatable, Sendable {
    /// Every line it says has a take, or a clip is filed under it
    case covered
    /// Some of its lines have a take
    case partly
    case notFound = "not_found"
}

/// One shot's footage.
public struct ShotFootage: Codable, Equatable, Sendable {
    public let cardID: Int
    public let coverage: ShotCoverage
    public let takes: Int
    public let keeperSeconds: Double

    enum CodingKeys: String, CodingKey {
        case coverage, takes
        case cardID = "card_id"
        case keeperSeconds = "keeper_seconds"
    }
}

/// `PUT /api/storyboards/{id}/footage/summary`.
public struct FootageSummary: Codable, Equatable, Sendable {
    public let clipCount: Int
    public let unsortedCount: Int
    public let filmedSeconds: Double
    public let keeperSeconds: Double
    public let shots: [ShotFootage]

    enum CodingKeys: String, CodingKey {
        case shots
        case clipCount = "clip_count"
        case unsortedCount = "unsorted_count"
        case filmedSeconds = "filmed_seconds"
        case keeperSeconds = "keeper_seconds"
    }
}

/// The numbers for every shot that takes time. A take is any marked run at
/// one of the shot's lines on the camera that leads its group; a shot with
/// nothing to say is covered once a clip is filed under it.
public func footageSummary(sort: FootageSort, plan: TrimPlan?, outline: StoryboardOutline,
                           matcher: FootageMatcher = FootageMatcher()) -> FootageSummary {
    var takes: [Int: Int] = [:]
    var keepers: [Int: Double] = [:]
    var lines: [Int: Set<Int>] = [:]
    for marks in (plan?.marks ?? [:]).values {
        for mark in marks where mark.fromAngle == nil {
            guard let shotID = mark.shotID, let lineIndex = mark.lineIndex else { continue }
            guard mark.kind == .keeper || mark.kind == .repeated || mark.kind == .falseStart else { continue }
            takes[shotID, default: 0] += 1
            if mark.kind == .keeper {
                keepers[shotID, default: 0] += mark.span.length
                lines[shotID, default: []].insert(lineIndex)
            } else if mark.kind == .repeated {
                lines[shotID, default: []].insert(lineIndex)
            }
        }
    }
    var filed = Set<Int>()
    for item in sort.scenes {
        for row in item.clips {
            for shot in row.shots { filed.insert(shot.id) }
        }
    }
    var wanted: [Int: Int] = [:]
    for line in scriptLines(of: outline) where matcher.counts(line) { wanted[line.shotID, default: 0] += 1 }

    var shots: [ShotFootage] = []
    for scene in outline.scenes {
        for shot in scene.shots where shot.takesTime {
            let said = lines[shot.id]?.count ?? 0
            let toSay = wanted[shot.id] ?? 0
            let coverage: ShotCoverage
            if toSay > 0, said >= toSay {
                coverage = .covered
            } else if said > 0 {
                coverage = .partly
            } else if filed.contains(shot.id) {
                coverage = toSay > 0 ? .partly : .covered
            } else {
                coverage = .notFound
            }
            shots.append(ShotFootage(cardID: shot.id, coverage: coverage, takes: takes[shot.id] ?? 0,
                                     keeperSeconds: ((keepers[shot.id] ?? 0) * 100).rounded() / 100))
        }
    }
    return FootageSummary(clipCount: sort.clipCount, unsortedCount: sort.unsorted.count,
                          filmedSeconds: (sort.filmedSeconds * 100).rounded() / 100,
                          keeperSeconds: ((plan?.keeperSeconds() ?? 0) * 100).rounded() / 100, shots: shots)
}
