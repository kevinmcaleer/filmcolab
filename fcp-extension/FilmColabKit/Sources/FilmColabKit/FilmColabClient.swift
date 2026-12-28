import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Something that turns a request into data, so tests can stand in for the network.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

extension URLSession: HTTPTransport {
    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw FilmColabError.unreachable
        }
        return (data, http)
    }
}

public enum FilmColabError: Error, Equatable, LocalizedError {
    case badToken
    case noAccess
    case notFound
    case empty
    case server(Int)
    case unreachable
    case unreadable
    /// The server's own words, for an answer a person can act on (no AI connected, over the monthly limit)
    case said(String)

    public var errorDescription: String? {
        switch self {
        case .badToken:
            return "FilmColab didn't accept that token. Make a new one on your profile page and paste it here."
        case .noAccess:
            return "You don't have access to that project. Ask its owner to share it with you."
        case .notFound:
            return "Couldn't find that project. It may have been deleted. Refresh the list and try again."
        case .empty:
            return "There's nothing to drag yet. Add shots on the storyboard, then refresh."
        case .server(let code):
            return "FilmColab had a problem (error \(code)). Try again in a minute."
        case .unreachable:
            return "Couldn't reach FilmColab. Check the server address and your connection."
        case .unreadable:
            return "FilmColab sent something the panel couldn't read. Update the panel and try again."
        case .said(let words):
            return words
        }
    }
}

/// Talks to a FilmColab server with a personal API token.
public struct FilmColabClient: Sendable {
    public let baseURL: URL
    private let token: String
    private let transport: HTTPTransport

    public init(baseURL: URL, token: String, transport: HTTPTransport = URLSession.shared) {
        self.baseURL = baseURL
        self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        self.transport = transport
    }

    /// Checks the token and says whose it is.
    public func account() async throws -> Account {
        try await get("api/auth/me")
    }

    /// Every project the token's owner can open, most recently used first.
    public func storyboards() async throws -> [StoryboardSummary] {
        var all: [StoryboardSummary] = []
        var page = 1
        while true {
            let list: StoryboardList = try await get(
                "api/storyboards",
                query: [URLQueryItem(name: "page", value: String(page)),
                        URLQueryItem(name: "page_size", value: "100")]
            )
            all += list.storyboards
            if list.storyboards.isEmpty || all.count >= list.total { return all }
            page += 1
        }
    }

    /// A project's scenes with their shots.
    public func outline(of storyboardID: Int) async throws -> StoryboardOutline {
        try await get("api/storyboards/\(storyboardID)/cards/hierarchy")
    }

    /// The PNG frame the storyboard draws for a shot.
    public func thumbnail(storyboardID: Int, cardID: Int) async throws -> Data {
        try await fetch("api/storyboards/\(storyboardID)/cards/\(cardID)/thumbnail")
    }

    /// One scene (its shots) or one shot as a compound clip, to drop on a timeline.
    public func clipFCPXML(storyboardID: Int, cardID: Int) async throws -> Data {
        try await fetch("api/export/storyboards/\(storyboardID)/fcpxml/cards/\(cardID)")
    }

    /// The whole project as one FCPXML document, to drop on a library.
    public func projectFCPXML(storyboardID: Int) async throws -> Data {
        try await fetch("api/export/storyboards/\(storyboardID)/fcpxml/project")
    }

    /// Chapter and to-do markers made from the script (issue #388), timed like
    /// the export, or like a real cut when `sequence` names one (#390).
    public func scriptMarkersFCPXML(storyboardID: Int, sequence: String? = nil) async throws -> Data {
        let query = sequence.map { [URLQueryItem(name: "sequence", value: $0)] } ?? []
        return try await fetch("api/export/storyboards/\(storyboardID)/fcpxml/script-markers", query: query)
    }

    /// Captions made from the script's spoken lines (issue #389), timed like
    /// the export, or like a real cut when `sequence` names one.
    public func captionsFCPXML(storyboardID: Int, sequence: String? = nil) async throws -> Data {
        let query = sequence.map { [URLQueryItem(name: "sequence", value: $0)] } ?? []
        return try await fetch("api/export/storyboards/\(storyboardID)/fcpxml/captions", query: query)
    }

    /// A line of the script as a Basic Title to drop on the timeline (issue #386).
    public func titleFCPXML(storyboardID: Int, text: String, seconds: Double) async throws -> Data {
        try await fetch("api/export/storyboards/\(storyboardID)/fcpxml/title", query: [
            URLQueryItem(name: "text", value: text),
            URLQueryItem(name: "seconds", value: String(format: "%.2f", min(max(seconds, 0.5), 60))),
        ])
    }

    /// Where each card sits in the exported project, for following the playhead.
    public func timeline(of storyboardID: Int) async throws -> TimelineMap {
        try await get("api/export/storyboards/\(storyboardID)/fcpxml/timeline")
    }

    /// Sets a shot's status, such as "pickup" (issue #391's shortcut).
    public func setShotStatus(storyboardID: Int, cardID: Int, status: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["shot_status": status])
        _ = try await fetch("api/storyboards/\(storyboardID)/cards/\(cardID)", method: "PUT", body: body)
    }

    /// Sends the Footage tab's numbers for the Edit page (issue #615): no media, no words.
    public func sendFootageSummary(storyboardID: Int, summary: FootageSummary) async throws {
        let body = try JSONEncoder().encode(summary)
        _ = try await fetch("api/storyboards/\(storyboardID)/footage/summary", method: "PUT", body: body)
    }

    /// The shot starts pinned in one Final Cut project (issue #390), by shot.
    public func sequenceStarts(storyboardID: Int, sequence: String) async throws -> [Int: Double] {
        let found: SequenceStarts = try await get("api/storyboards/\(storyboardID)/sequence-starts",
                                                  query: [URLQueryItem(name: "sequence", value: sequence)])
        var starts: [Int: Double] = [:]
        for start in found.starts { starts[start.cardID] = start.startSeconds }
        return starts
    }

    /// Pins where a shot starts in a Final Cut project, as "Starts here" does.
    public func pinSequenceStart(storyboardID: Int, cardID: Int, sequence: String, seconds: Double) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["sequence_name": sequence, "start_seconds": seconds])
        _ = try await fetch("api/storyboards/\(storyboardID)/sequence-starts/\(cardID)", method: "PUT", body: body)
    }

    /// What the person's own AI model makes of some clips (epic #674): a
    /// summary of each and the scene it seems to be about. Only their words
    /// are sent, never the video.
    public func footageBrief(storyboardID: Int, clips: [ClipForBrief]) async throws -> BriefReply {
        let body = try JSONEncoder().encode(["clips": clips])
        let data = try await fetch("api/storyboards/\(storyboardID)/footage/brief", method: "POST", body: body,
                                   timeout: 120, saying: [400, 402, 409, 429, 502])
        do {
            return try JSONDecoder().decode(BriefReply.self, from: data)
        } catch {
            throw FilmColabError.unreadable
        }
    }

    /// What a footage brief of these clips would cost on the person's own
    /// model, before any pictures are sent (issue #678). Nothing is spent.
    public func footageBriefEstimate(storyboardID: Int, clips: [ClipForBrief]) async throws -> BriefEstimate {
        let body = try JSONEncoder().encode(["clips": clips])
        let data = try await fetch("api/storyboards/\(storyboardID)/footage/brief/estimate", method: "POST", body: body,
                                   timeout: 60, saying: [400])
        do {
            return try JSONDecoder().decode(BriefEstimate.self, from: data)
        } catch {
            throw FilmColabError.unreadable
        }
    }

    // MARK: A story from the footage (issue #680)

    /// The story shapes a draft can follow.
    public func storyShapes() async throws -> [StoryShape] {
        let reply: StoryShapes = try await get("api/footage/story-shapes")
        return reply.shapes
    }

    private struct StoryRequest: Encodable {
        let clips: [StoryClip]
        let shape: String?
    }

    private func decoded<T: Decodable>(_ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw FilmColabError.unreadable
        }
    }

    /// What drafting a story from these clips would cost. Nothing is spent.
    public func footageStoryEstimate(storyboardID: Int, clips: [StoryClip], shape: String?) async throws -> StoryEstimate {
        let body = try JSONEncoder().encode(StoryRequest(clips: clips, shape: shape))
        return try decoded(try await fetch("api/storyboards/\(storyboardID)/footage/story/estimate", method: "POST",
                                           body: body, timeout: 60, saying: [400]))
    }

    /// Scenes, beats and selects drafted from the clips on the person's own key. Nothing is written.
    public func footageStory(storyboardID: Int, clips: [StoryClip], shape: String?) async throws -> StoryDraft {
        let body = try JSONEncoder().encode(StoryRequest(clips: clips, shape: shape))
        return try decoded(try await fetch("api/storyboards/\(storyboardID)/footage/story", method: "POST", body: body,
                                           timeout: 240, saying: [400, 402, 409, 429, 502]))
    }

    /// Writes the kept scenes into the project's script.
    public func applyStory(storyboardID: Int, _ apply: StoryApply) async throws {
        let body = try JSONEncoder().encode(apply)
        _ = try await fetch("api/storyboards/\(storyboardID)/footage/story/apply", method: "POST", body: body,
                            timeout: 60, saying: [400])
    }

    // MARK: Gaps in the footage (issue #705)

    private struct GapsRequest: Encodable {
        let clips: [StoryClip]
        let shots: [ShotClips]
    }

    /// What a gap check would cost. Nothing is spent.
    public func footageGapsEstimate(storyboardID: Int, clips: [StoryClip], shots: [ShotClips]) async throws -> StoryEstimate {
        let body = try JSONEncoder().encode(GapsRequest(clips: clips, shots: shots))
        return try decoded(try await fetch("api/storyboards/\(storyboardID)/footage/gaps/estimate", method: "POST",
                                           body: body, timeout: 60, saying: [400]))
    }

    /// What still needs filming, on the person's own key. Nothing is written.
    public func footageGaps(storyboardID: Int, clips: [StoryClip], shots: [ShotClips]) async throws -> GapsReply {
        let body = try JSONEncoder().encode(GapsRequest(clips: clips, shots: shots))
        return try decoded(try await fetch("api/storyboards/\(storyboardID)/footage/gaps", method: "POST", body: body,
                                           timeout: 240, saying: [400, 402, 409, 429, 502]))
    }

    /// The kept gaps as pickup shots on the Shoot page.
    public func addPickups(storyboardID: Int, gaps: [FootageGap]) async throws {
        let body = try JSONEncoder().encode(["gaps": gaps])
        _ = try await fetch("api/storyboards/\(storyboardID)/footage/gaps/pickups", method: "POST", body: body,
                            timeout: 60, saying: [400, 403])
    }

    /// The best take of each line by delivery (issue #679), on the person's own key.
    public func bestTakes(storyboardID: Int, lines: [LineTakes]) async throws -> TakePicks {
        let body = try JSONEncoder().encode(["lines": lines])
        return try decoded(try await fetch("api/storyboards/\(storyboardID)/footage/best-takes", method: "POST",
                                           body: body, timeout: 120, saying: [400, 402, 409, 429, 502]))
    }

    /// A fresh phone pairing code for the project's teleprompter.
    public func pairing(for storyboardID: Int) async throws -> Pairing {
        try await get("api/storyboards/\(storyboardID)/teleprompter/pairing", method: "POST")
    }

    /// A FilmColab page signed in with this token, for hosting in the panel.
    /// The token rides in the fragment, which is never sent to the server.
    public func hostedPageURL(_ path: String) -> URL {
        var parts = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        parts.fragment = "token=\(token)"
        return parts.url!
    }

    /// The web page for a project, to open in a browser.
    public func webURL(of storyboardID: Int) -> URL {
        baseURL.appendingPathComponent("storyboards/\(storyboardID)")
    }

    private static let queryValueAllowed: CharacterSet = {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#/")
        return allowed
    }()

    func request(_ path: String, query: [URLQueryItem] = [], method: String = "GET", body: Data? = nil,
                 timeout: TimeInterval = 20) -> URLRequest {
        var parts = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty {
            // URLComponents leaves "&", "=" and "+" alone in values; a title's text can hold them
            parts.percentEncodedQueryItems = query.map {
                URLQueryItem(name: $0.name, value: $0.value?.addingPercentEncoding(withAllowedCharacters: Self.queryValueAllowed))
            }
        }
        var request = URLRequest(url: parts.url!)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = timeout
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], method: String = "GET") async throws -> T {
        let data = try await fetch(path, query: query, method: method)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw FilmColabError.unreadable
        }
    }

    /// `saying` lists the statuses whose `detail` is read out to the person as it is.
    private func fetch(_ path: String, query: [URLQueryItem] = [], method: String = "GET",
                       body: Data? = nil, timeout: TimeInterval = 20, saying: Set<Int> = []) async throws -> Data {
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport.send(request(path, query: query, method: method, body: body,
                                                                timeout: timeout))
        } catch let error as FilmColabError {
            throw error
        } catch {
            throw FilmColabError.unreachable
        }
        if saying.contains(response.statusCode),
           let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let detail = answer["detail"] as? String, !detail.isEmpty {
            throw FilmColabError.said(detail)
        }
        switch response.statusCode {
        case 200..<300: return data
        case 401: throw FilmColabError.badToken
        case 403: throw FilmColabError.noAccess
        case 400: throw FilmColabError.empty
        case 404: throw FilmColabError.notFound
        default: throw FilmColabError.server(response.statusCode)
        }
    }
}

/// `GET /api/storyboards/{id}/sequence-starts`.
struct SequenceStarts: Decodable {
    struct Start: Decodable {
        let cardID: Int
        let startSeconds: Double

        enum CodingKeys: String, CodingKey {
            case cardID = "card_id"
            case startSeconds = "start_seconds"
        }
    }

    let starts: [Start]
}
