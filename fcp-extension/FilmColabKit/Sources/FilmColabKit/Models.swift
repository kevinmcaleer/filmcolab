import Foundation

/// A shot with no duration set runs this long, as on the storyboard page.
public let defaultShotSeconds = 3

/// One project as `GET /api/storyboards` lists it.
public struct StoryboardSummary: Decodable, Identifiable, Hashable {
    public let id: Int
    public let title: String
    public let description: String?
    public let durationSeconds: Int?
    /// How long the video is meant to be, when the project says
    public let targetSeconds: Int?

    enum CodingKeys: String, CodingKey {
        case id, title, description
        case durationSeconds = "duration_seconds"
        case targetSeconds = "target_seconds"
    }

    public init(id: Int, title: String, description: String? = nil, durationSeconds: Int? = nil,
                targetSeconds: Int? = nil) {
        self.id = id
        self.title = title
        self.description = description
        self.durationSeconds = durationSeconds
        self.targetSeconds = targetSeconds
    }
}

struct StoryboardList: Decodable {
    let storyboards: [StoryboardSummary]
    let total: Int
}

/// A shot card as the hierarchy endpoint returns it.
public struct Shot: Decodable, Identifiable, Hashable, Sendable {
    public let id: Int
    public let title: String
    public let position: Int
    public let duration: Int?
    public let cameraDirection: String?
    public let dialogue: String?
    public let markdownContent: String?
    public let shotStatus: String?
    public let cardType: String?
    /// The kind the `!` line names, as people read it ("Talking head").
    /// Nil when it names none, or from a server that does not send it yet.
    public let shotKindLabel: String?
    /// Who speaks in the shot, from its `@NAME` cues. Nil from an older server.
    public let speakers: [String]?
    /// When the shot was last marked Filmed, as the server writes it
    /// (issue #616). Nil when it never was, or from an older server.
    public let filmedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, title, position, duration, dialogue, speakers
        case filmedAt = "filmed_at"
        case cameraDirection = "camera_direction"
        case markdownContent = "markdown_content"
        case shotStatus = "shot_status"
        case cardType = "card_type"
        case shotKindLabel = "shot_kind_label"
    }

    public init(id: Int, title: String, position: Int = 0, duration: Int? = nil,
                cameraDirection: String? = nil, dialogue: String? = nil,
                markdownContent: String? = nil, shotStatus: String? = nil, cardType: String? = nil,
                shotKindLabel: String? = nil, speakers: [String]? = nil, filmedAt: String? = nil) {
        self.filmedAt = filmedAt
        self.id = id
        self.title = title
        self.position = position
        self.duration = duration
        self.cameraDirection = cameraDirection
        self.dialogue = dialogue
        self.markdownContent = markdownContent
        self.shotStatus = shotStatus
        self.cardType = cardType
        self.shotKindLabel = shotKindLabel
        self.speakers = speakers
    }

    /// Note cards sit among the shots but take no time, as on the companion page.
    public var takesTime: Bool { cardType != "note" }

    /// How long the shot runs, in seconds.
    public var seconds: Int { takesTime ? (duration ?? defaultShotSeconds) : 0 }

    /// The shot's type for the shot list: "Talking head", "Screen recording",
    /// "Close-up"…, "Note" for a note card, else plain "Shot".
    public var typeLabel: String {
        if cardType == "note" { return "Note" }
        if let label = shotKindLabel?.trimmingCharacters(in: .whitespaces), !label.isEmpty { return label }
        return "Shot"
    }

    /// A title someone typed, else the first words of what the shot says or
    /// shows, so an untitled shot doesn't read "TALKING HEAD" twice (as the
    /// Shoot page does it).
    public var listTitle: String {
        let typed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let direction = (cameraDirection ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !typed.isEmpty && typed.uppercased() != direction.uppercased() { return typed }
        let skip = ["@", "!", "#", ">", "//", "("]
        let line = (markdownContent ?? "").components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { line in !line.isEmpty && !skip.contains { line.hasPrefix($0) } }
        guard let line else { return typed.isEmpty ? "Untitled shot" : typed }
        let words = line.split(whereSeparator: \.isWhitespace)
        return words.count > 8 ? words.prefix(8).joined(separator: " ") + "\u{2026}" : line
    }

    /// Who speaks in the shot, joined for the shot list: "Kev, Mara", or nil.
    public var cast: String? {
        let names = (speakers ?? []).filter { !$0.isEmpty }
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    /// The words to show under the shot: its dialogue, else its markdown.
    public var script: String? {
        [dialogue, markdownContent]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }
}

/// A scene and its shots, in storyboard order.
public struct StoryboardScene: Decodable, Identifiable, Hashable, Sendable {
    public let id: Int
    public let title: String
    public let position: Int
    public let shots: [Shot]
    /// Story beats written in the scene's section of the script
    /// (`// Beat: Hook`). Nil from a server that does not send them yet.
    public let beats: [String]?

    public init(id: Int, title: String, position: Int = 0, shots: [Shot] = [], beats: [String]? = nil) {
        self.id = id
        self.title = title
        self.position = position
        self.shots = shots
        self.beats = beats
    }

    /// The scene runs as long as its shots.
    public var seconds: Int { shots.reduce(0) { $0 + $1.seconds } }
}

/// `GET /api/storyboards/{id}/cards/hierarchy`.
public struct StoryboardOutline: Decodable, Hashable, Sendable {
    public let scenes: [StoryboardScene]

    public init(scenes: [StoryboardScene]) {
        self.scenes = scenes
    }

    public var totalSeconds: Int { scenes.reduce(0) { $0 + $1.seconds } }

    /// The shots that take time, in order.
    public var timedShots: [Shot] { scenes.flatMap(\.shots).filter(\.takesTime) }

    /// Each shot's number as the Shoot page shows it, scene.shot: "3.2"
    /// is the second shot of the third scene.
    public var shotCodes: [Int: String] { FilmColabKit.shotCodes(of: self) }

    /// Where each shot starts, in seconds from the start of the storyboard.
    /// The playhead mapping (issue #151) reads this.
    public var shotStarts: [Int: Int] {
        var starts: [Int: Int] = [:]
        var offset = 0
        for shot in timedShots {
            starts[shot.id] = offset
            offset += shot.seconds
        }
        return starts
    }
}

/// `GET /api/auth/me`, only the parts the panel shows.
public struct Account: Decodable, Hashable {
    public let username: String?
    public let email: String?

    public init(username: String? = nil, email: String? = nil) {
        self.username = username
        self.email = email
    }

    public var displayName: String { username ?? email ?? "your account" }
}
