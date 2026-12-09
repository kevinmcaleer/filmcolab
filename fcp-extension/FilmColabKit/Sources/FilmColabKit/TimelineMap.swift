import Foundation

/// Where each card sits in the full FCPXML export's project, from
/// `GET /api/export/storyboards/{id}/fcpxml/timeline`. The panel uses it to
/// map the Final Cut playhead to a shot and back (issue #151).
public struct TimelineMap: Decodable, Hashable {
    public struct Entry: Decodable, Hashable {
        public let cardID: Int
        public let cardType: String
        public let title: String
        public let start: Int
        public let duration: Int

        enum CodingKeys: String, CodingKey {
            case cardID = "card_id"
            case cardType = "card_type"
            case title, start, duration
        }

        public init(cardID: Int, cardType: String = "shot", title: String = "", start: Int, duration: Int) {
            self.cardID = cardID
            self.cardType = cardType
            self.title = title
            self.start = start
            self.duration = duration
        }
    }

    public let projectName: String
    public let duration: Int
    public let cards: [Entry]

    enum CodingKeys: String, CodingKey {
        case projectName = "project_name"
        case duration, cards
    }

    public init(projectName: String, cards: [Entry]) {
        self.projectName = projectName
        self.cards = cards
        self.duration = cards.map { $0.start + $0.duration }.max() ?? 0
    }

    /// The export names its project after the storyboard. Final Cut adds a
    /// number when the name is taken ("Factory tour 1"), so that matches too.
    public func matches(sequenceName: String?) -> Bool {
        guard let name = sequenceName?.trimmingCharacters(in: .whitespaces), !name.isEmpty else { return false }
        let project = projectName.trimmingCharacters(in: .whitespaces)
        if name.caseInsensitiveCompare(project) == .orderedSame { return true }
        guard name.lowercased().hasPrefix(project.lowercased() + " ") else { return false }
        let suffix = name.dropFirst(project.count + 1)
        return !suffix.isEmpty && suffix.allSatisfy(\.isNumber)
    }

    /// The card under a playhead position, in seconds from the project start.
    public func card(at seconds: Double) -> Entry? {
        guard seconds >= 0 else { return nil }
        return cards.first { Double($0.start) <= seconds && seconds < Double($0.start + $0.duration) }
    }

    /// Where a card starts, in seconds from the project start.
    public func start(of cardID: Int) -> Int? {
        cards.first { $0.cardID == cardID }?.start
    }
}

/// Pasteboard types Final Cut reads FCPXML from, most specific first. The
/// server writes FCPXML 1.11.
public let fcpxmlPasteboardTypes = [
    "com.apple.finalcutpro.xml.v1-11",
    "com.apple.finalcutpro.xml"
]
