import Foundation

// Angles (issue #611, epic 618): which clips of an event recorded the same
// moment on different cameras, and how far apart they started.

/// The cameras of a shoot. Each always gets the same angle name.
public enum CameraRole: String, Codable, Sendable, CaseIterable {
    /// The host or overhead camera: the default picture and the sound to use
    case main
    /// A recorder with no picture
    case sound
    case phone
    case insta360

    public var defaultName: String {
        switch self {
        case .main: return "Main"
        case .sound: return "Sound"
        case .phone: return "iPhone"
        case .insta360: return "Insta360"
        }
    }

    /// The order angles are listed in, and which one a group's marks come from.
    var rank: Int {
        switch self {
        case .main: return 0
        case .sound: return 1
        case .phone: return 2
        case .insta360: return 3
        }
    }
}

/// Which camera a clip is from, by what its file says or how it is named.
public func cameraRole(camera: String?, fileName: String, hasPicture: Bool) -> CameraRole {
    let name = (camera ?? cameraName(make: nil, model: nil, fileName: fileName) ?? "").lowercased()
    if name.contains("insta") { return .insta360 }
    if name.contains("iphone") || name.contains("ipad") { return .phone }
    return hasPicture ? .main : .sound
}

public func cameraRole(of record: Transcript) -> CameraRole {
    cameraRole(camera: record.camera, fileName: URL(fileURLWithPath: record.path).lastPathComponent,
               hasPicture: record.width != nil && record.height != nil)
}

/// One clip of a group.
public struct AngleMember: Equatable, Sendable {
    public let path: String
    public let clipName: String
    public let role: CameraRole
    /// Seconds after the group's first clip started that this one did
    public let start: Double
    public let duration: Double

    public init(path: String, clipName: String, role: CameraRole, start: Double, duration: Double) {
        self.path = path
        self.clipName = clipName
        self.role = role
        self.start = start
        self.duration = duration
    }
}

/// Clips that recorded the same moment, main camera first.
public struct AngleGroup: Equatable, Sendable, Identifiable {
    public let members: [AngleMember]

    public init(members: [AngleMember]) {
        self.members = members
    }

    public var id: String { members.first?.path ?? "" }

    public func member(_ path: String) -> AngleMember? {
        members.first { $0.path == path }
    }

    /// The camera whose words and marks stand for the whole group.
    public var leadRole: CameraRole? { members.first?.role }

    public func isLead(_ path: String) -> Bool {
        guard let member = member(path) else { return false }
        return member.role == leadRole
    }

    /// The parts of a clip, in its own seconds, that a lead clip also recorded.
    func covered(in member: AngleMember) -> [TimeSpan] {
        var spans: [TimeSpan] = []
        for lead in members where lead.role == leadRole && lead.path != member.path {
            let start = max(0, lead.start - member.start)
            let end = min(member.duration, lead.start + lead.duration - member.start)
            if end > start { spans.append(TimeSpan(start: start, end: end)) }
        }
        return spans
    }
}

/// Finds the groups. Two clips from different cameras belong together when
/// the same words are said the same time apart in both, or, where one of
/// them has too few words to tell, when their recording times overlap.
public struct AngleFinder {
    /// Word pairs this close in their time difference agree
    public var bin = 0.25
    /// At least this many words must agree
    public var minimumShared = 8
    /// And this share of the words both clips could have in common
    public var minimumShare = 0.5
    /// A word said more often than this in a clip tells nothing
    public var maximumRepeats = 12
    /// By the clock alone, this share of the shorter clip must overlap
    public var clockOverlap = 0.5
    /// How far the sound may move a start worked out from the words, and
    /// one from the cameras' clocks, which can be seconds out
    public var soundSearch = 0.5
    public var clockSoundSearch = 5.0

    public init() {}

    struct Heard {
        let record: Transcript
        let role: CameraRole
        /// Words worth comparing, with when they start
        var words: [(String, Double)] = []
        var starts: [String: [Double]] = [:]
    }

    func heard(_ record: Transcript) -> Heard {
        var all: [(String, Double)] = []
        var counts: [String: Int] = [:]
        for word in record.words {
            let token = matchTokens(word.text).joined()
            if token.isEmpty { continue }
            all.append((token, word.start))
            counts[token, default: 0] += 1
        }
        var made = Heard(record: record, role: cameraRole(of: record))
        for (token, start) in all where (counts[token] ?? 0) <= maximumRepeats {
            made.words.append((token, start))
            made.starts[token, default: []].append(start)
        }
        return made
    }

    /// How many seconds after `first` started `second` did (negative when it
    /// started earlier), from the words they share. Nil when they share too few.
    public func lag(from first: Transcript, to second: Transcript) -> Double? {
        lag(heard(first), heard(second))
    }

    func lag(_ first: Heard, _ second: Heard) -> Double? {
        guard first.words.count >= minimumShared, second.words.count >= minimumShared else { return nil }
        var votes: [Int: Int] = [:]
        for (token, start) in first.words {
            guard let others = second.starts[token] else { continue }
            for other in others {
                votes[Int(((start - other) / bin).rounded(.down)), default: 0] += 1
            }
        }
        // The fullest pair of neighbouring bins, so a difference on an edge is not split
        var best = 0, bestVotes = 0
        for (index, count) in votes {
            let both = count + (votes[index + 1] ?? 0)
            if both > bestVotes || (both == bestVotes && index < best) {
                best = index
                bestVotes = both
            }
        }
        guard bestVotes >= minimumShared else { return nil }
        // The middle of the differences that agree
        let low = Double(best) * bin, high = Double(best + 2) * bin
        var agreed: [Double] = []
        for (token, start) in first.words {
            guard let others = second.starts[token] else { continue }
            for other in others where start - other >= low && start - other < high {
                agreed.append(start - other)
            }
        }
        agreed.sort()
        let apart = agreed[agreed.count / 2]
        // Of the words said while both were recording, enough must agree
        let from = max(0, apart), to = min(first.record.duration, apart + second.record.duration)
        var mine = 0, theirs = 0
        for (_, start) in first.words where start >= from && start <= to { mine += 1 }
        for (_, start) in second.words where start + apart >= from && start + apart <= to { theirs += 1 }
        guard Double(bestVotes) >= minimumShare * Double(min(mine, theirs)) else { return nil }
        return apart
    }

    /// The same by the cameras' clocks, for a clip with nothing said in it.
    func clockLag(_ first: Heard, _ second: Heard) -> Double? {
        guard first.words.count < minimumShared || second.words.count < minimumShared,
              let a = first.record.recordedAt, let b = second.record.recordedAt else { return nil }
        let apart = b - a
        let overlap = min(first.record.duration, apart + second.record.duration) - max(0, apart)
        let shorter = min(first.record.duration, second.record.duration)
        guard shorter > 0, overlap >= clockOverlap * shorter else { return nil }
        return apart
    }

    /// How far apart two clips started: from their words or the clock, then
    /// made exact by their sound where both clips have it and it agrees.
    func tightened(_ first: Heard, _ second: Heard) -> Double? {
        let byWords = lag(first, second)
        guard let rough = byWords ?? clockLag(first, second) else { return nil }
        guard let a = first.record.sound, let b = second.record.sound else { return rough }
        return tightenLag(first: a, second: b, near: rough,
                          search: byWords == nil ? clockSoundSearch : soundSearch) ?? rough
    }

    public func groups(_ transcripts: [Transcript]) -> [AngleGroup] {
        var records: [Heard] = []
        for record in transcripts.sorted(by: { $0.path < $1.path }) { records.append(heard(record)) }
        guard records.count > 1 else { return [] }
        // Who started how long after whom
        var links: [Int: [(Int, Double)]] = [:]
        for i in 0..<(records.count - 1) {
            for j in (i + 1)..<records.count where records[i].role != records[j].role {
                guard let apart = tightened(records[i], records[j]) else { continue }
                links[i, default: []].append((j, apart))
                links[j, default: []].append((i, -apart))
            }
        }
        var starts: [Int: Double] = [:]
        var groups: [AngleGroup] = []
        for seed in 0..<records.count where starts[seed] == nil && links[seed] != nil {
            starts[seed] = 0
            var found = [seed]
            var next = 0
            while next < found.count {
                let from = found[next]
                next += 1
                for (to, apart) in links[from] ?? [] where starts[to] == nil {
                    starts[to] = (starts[from] ?? 0) + apart
                    found.append(to)
                }
            }
            var earliest = 0.0
            for index in found { earliest = min(earliest, starts[index] ?? 0) }
            var members: [AngleMember] = []
            for index in found {
                let record = records[index].record
                members.append(AngleMember(path: record.path, clipName: record.clipName, role: records[index].role,
                                           start: (starts[index] ?? 0) - earliest, duration: record.duration))
            }
            members.sort { a, b in
                if a.role != b.role { return a.role.rank < b.role.rank }
                if a.start != b.start { return a.start < b.start }
                return a.path < b.path
            }
            groups.append(AngleGroup(members: members))
        }
        return groups
    }
}

/// The matched clips, once for filing and once for trimming.
public struct AngledClips: Equatable, Sendable {
    /// Every angle carries the lead camera's takes, so it is filed with it
    public let forSort: [ClipMatch]
    /// Only the lead camera's takes of a moment, so a line said once is one take
    public let forTrim: [ClipMatch]
}

/// Lets a group's lead camera speak for the others: where a lead clip also
/// recorded, another angle's own takes give way to the lead's, moved to that
/// angle's time.
public func shareTakes(_ clips: [ClipMatch], groups: [AngleGroup]) -> AngledClips {
    var byPath: [String: ClipMatch] = [:]
    for clip in clips { byPath[clip.path] = clip }
    var forSort: [ClipMatch] = []
    var forTrim: [ClipMatch] = []
    for clip in clips {
        var group: AngleGroup?
        for candidate in groups where candidate.member(clip.path) != nil { group = candidate }
        guard let group, let member = group.member(clip.path), !group.isLead(clip.path) else {
            forSort.append(clip)
            forTrim.append(clip)
            continue
        }
        let covered = group.covered(in: member)
        var own: [LineTake] = []
        for take in clip.takes {
            let middle = (take.take.start + take.take.end) / 2
            if !covered.contains(where: { middle >= $0.start && middle <= $0.end }) { own.append(take) }
        }
        var shared = own
        var confidence = clip.confidence
        for lead in group.members where lead.role == group.leadRole {
            let shift = lead.start - member.start
            for take in byPath[lead.path]?.takes ?? [] {
                let start = take.take.start + shift, end = take.take.end + shift
                let middle = (start + end) / 2
                guard middle >= 0, middle <= member.duration else { continue }
                let moved = TakeMatch(clipName: clip.clipName, path: clip.path, start: max(0, start),
                                      end: min(member.duration, end), score: take.take.score)
                shared.append(LineTake(sceneID: take.sceneID, shotID: take.shotID, lineIndex: take.lineIndex,
                                       line: take.line, take: moved))
                confidence = max(confidence, take.take.score)
            }
        }
        shared.sort { $0.take.start < $1.take.start }
        forTrim.append(ClipMatch(path: clip.path, clipName: clip.clipName, duration: clip.duration,
                                 camera: clip.camera, recordedAt: clip.recordedAt, takes: own,
                                 confidence: own.isEmpty ? 0 : clip.confidence))
        forSort.append(ClipMatch(path: clip.path, clipName: clip.clipName, duration: clip.duration,
                                 camera: clip.camera, recordedAt: clip.recordedAt, takes: shared,
                                 confidence: confidence))
    }
    return AngledClips(forSort: forSort, forTrim: forTrim)
}

/// Copies the lead camera's marks onto a group's other angles, so every
/// angle keeps and rejects the same moments. A copied mark names the clip it
/// came from and is not counted twice.
public func shareMarks(_ plan: TrimPlan, groups: [AngleGroup]) -> TrimPlan {
    var marks = plan.marks
    for group in groups {
        for member in group.members where member.role != group.leadRole {
            let covered = group.covered(in: member)
            var mine: [TrimMark] = []
            for mark in plan.marks(of: member.path) {
                for piece in Trimmer.subtract(covered, from: mark.span) where piece.length >= 0.2 {
                    mine.append(TrimMark(kind: mark.kind, span: piece, shotID: mark.shotID,
                                         lineIndex: mark.lineIndex, line: mark.line, score: mark.score))
                }
            }
            for lead in group.members where lead.role == group.leadRole {
                let shift = lead.start - member.start
                for mark in plan.marks(of: lead.path) {
                    let start = max(0, mark.span.start + shift)
                    let end = min(member.duration, mark.span.end + shift)
                    guard end - start >= 0.2 else { continue }
                    mine.append(TrimMark(kind: mark.kind, span: TimeSpan(start: start, end: end),
                                         shotID: mark.shotID, lineIndex: mark.lineIndex, line: mark.line,
                                         score: mark.score, fromAngle: lead.path))
                }
            }
            mine.sort { $0.span.start < $1.span.start }
            marks[member.path] = mine
        }
    }
    return TrimPlan(marks: marks)
}
