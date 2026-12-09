import AppKit
import FilmColabKit

/// Everything the panel shows, and the calls that change it.
@MainActor
final class PanelModel: ObservableObject {
    enum Screen: Equatable {
        case signIn
        case storyboards
        case outline(StoryboardSummary)
    }

    @Published private(set) var screen: Screen = .signIn
    @Published private(set) var account: Account?
    @Published private(set) var storyboards: [StoryboardSummary] = []
    @Published private(set) var outline: StoryboardOutline?
    @Published private(set) var thumbnails: [Int: NSImage] = [:]
    @Published private(set) var isLoading = false
    @Published var errorMessage: String?
    @Published var serverText: String
    @Published var tokenText = ""
    @Published private(set) var timelineMap: TimelineMap?
    @Published private(set) var timelineState = TimelineState()

    private var client: FilmColabClient?
    private var loadTask: Task<Void, Never>?
    private let defaults = UserDefaults.standard
    private let timeline = TimelineBridge()

    private enum Key {
        static let server = "serverURL"
        static let lastStoryboard = "lastStoryboardID"
    }

    static let defaultServer = "https://www.filmcolab.net"

    init() {
        serverText = UserDefaults.standard.string(forKey: Key.server) ?? Self.defaultServer
        if let url = serverURL(from: serverText), let token = Keychain.token() {
            client = FilmColabClient(baseURL: url, token: token)
            screen = .storyboards
        }
        timeline.onChange = { [weak self] state in
            guard let self, self.timelineState != state else { return }
            self.timelineState = state
        }
    }

    var profileURL: URL? {
        serverURL(from: serverText)?.appendingPathComponent("profile")
    }

    var canSignIn: Bool {
        serverURL(from: serverText) != nil && looksLikeAPIToken(tokenText) && !isLoading
    }

    // MARK: Lifecycle

    /// Final Cut shows the panel again: pick up changes made on the web.
    func reopened() {
        timeline.start()
        guard client != nil else { return }
        refresh()
    }

    func closed() {
        timeline.stop()
        loadTask?.cancel()
        isLoading = false
    }

    // MARK: Following the playhead (issue #151)

    /// Final Cut's timeline is reachable (false in builds without the SDK).
    var canSeeTimeline: Bool { timeline.isAvailable }

    /// The open Final Cut project is this storyboard's FCPXML export.
    var isFollowing: Bool {
        timelineMap?.matches(sequenceName: timelineState.sequenceName) == true
    }

    /// The scene or shot under Final Cut's playhead.
    var currentCardID: Int? {
        guard isFollowing, let seconds = timelineState.playheadSeconds else { return nil }
        return timelineMap?.card(at: seconds)?.cardID
    }

    /// Moves Final Cut's playhead to the start of a scene or shot.
    func jump(to cardID: Int) {
        guard isFollowing, let start = timelineMap?.start(of: cardID) else { return }
        timeline.movePlayhead(toSeconds: Double(start))
    }

    // MARK: Dragging into Final Cut (issue #150)

    func dragProvider(forCard cardID: Int, named name: String, in storyboard: StoryboardSummary) -> NSItemProvider {
        let client = client
        return fcpxmlItemProvider(named: name) { [weak self] in
            guard let client else { throw FilmColabError.badToken }
            do {
                return try await client.clipFCPXML(storyboardID: storyboard.id, cardID: cardID)
            } catch {
                await self?.show(error)
                throw error
            }
        }
    }

    func dragProvider(forProject storyboard: StoryboardSummary) -> NSItemProvider {
        let client = client
        return fcpxmlItemProvider(named: storyboard.title) { [weak self] in
            guard let client else { throw FilmColabError.badToken }
            do {
                return try await client.projectFCPXML(storyboardID: storyboard.id)
            } catch {
                await self?.show(error)
                throw error
            }
        }
    }

    private func show(_ error: Error) {
        errorMessage = (error as? LocalizedError)?.errorDescription ?? "Couldn't drag that into Final Cut. Try again."
    }

    // MARK: Signing in

    func signIn() {
        guard let url = serverURL(from: serverText) else {
            errorMessage = "Enter the address you use for FilmColab, such as www.filmcolab.net."
            return
        }
        let token = tokenText.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidate = FilmColabClient(baseURL: url, token: token)
        run {
            let account = try await candidate.account()
            guard Keychain.save(token) else {
                throw PanelError.keychain
            }
            self.defaults.set(url.absoluteString, forKey: Key.server)
            self.serverText = url.absoluteString
            self.tokenText = ""
            self.client = candidate
            self.account = account
            self.screen = .storyboards
            try await self.loadStoryboards()
        }
    }

    func signOut() {
        loadTask?.cancel()
        Keychain.delete()
        defaults.removeObject(forKey: Key.lastStoryboard)
        client = nil
        account = nil
        storyboards = []
        outline = nil
        timelineMap = nil
        thumbnails = [:]
        errorMessage = nil
        screen = .signIn
    }

    // MARK: Browsing

    func refresh() {
        switch screen {
        case .signIn:
            return
        case .storyboards:
            run { try await self.loadStoryboards(reopenLast: true) }
        case .outline(let storyboard):
            run { try await self.loadOutline(of: storyboard) }
        }
    }

    func open(_ storyboard: StoryboardSummary) {
        defaults.set(storyboard.id, forKey: Key.lastStoryboard)
        outline = nil
        timelineMap = nil
        thumbnails = [:]
        screen = .outline(storyboard)
        run { try await self.loadOutline(of: storyboard) }
    }

    func showStoryboards() {
        defaults.removeObject(forKey: Key.lastStoryboard)
        loadTask?.cancel()
        outline = nil
        screen = .storyboards
        run { try await self.loadStoryboards() }
    }

    func webURL(of storyboard: StoryboardSummary) -> URL? {
        client?.webURL(of: storyboard.id)
    }

    // MARK: Loading

    private func loadStoryboards(reopenLast: Bool = false) async throws {
        guard let client else { return }
        if account == nil { account = try await client.account() }
        storyboards = try await client.storyboards()
        let lastID = defaults.integer(forKey: Key.lastStoryboard)
        if reopenLast, let last = storyboards.first(where: { $0.id == lastID }) {
            screen = .outline(last)
            try await loadOutline(of: last)
        }
    }

    private func loadOutline(of storyboard: StoryboardSummary) async throws {
        guard let client else { return }
        async let map = try? client.timeline(of: storyboard.id)
        let loaded = try await client.outline(of: storyboard.id)
        let loadedMap = await map
        guard screen == .outline(storyboard) else { return }
        outline = loaded
        timelineMap = loadedMap
        await loadThumbnails(for: loaded, of: storyboard, using: client)
    }

    private func loadThumbnails(for outline: StoryboardOutline, of storyboard: StoryboardSummary,
                                using client: FilmColabClient) async {
        for shot in outline.scenes.flatMap(\.shots) {
            if Task.isCancelled { return }
            guard let data = try? await client.thumbnail(storyboardID: storyboard.id, cardID: shot.id),
                  let image = NSImage(data: data) else { continue }
            thumbnails[shot.id] = image
        }
    }

    /// Runs one load at a time, showing progress and a readable error.
    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        loadTask?.cancel()
        errorMessage = nil
        isLoading = true
        loadTask = Task { [weak self] in
            do {
                try await work()
            } catch is CancellationError {
            } catch let error as FilmColabError where error == .badToken {
                self?.signOut()
                self?.errorMessage = error.errorDescription
            } catch {
                if !Task.isCancelled {
                    self?.errorMessage = (error as? LocalizedError)?.errorDescription
                        ?? "Something went wrong. Try again."
                }
            }
            if !Task.isCancelled { self?.isLoading = false }
        }
    }
}

enum PanelError: LocalizedError {
    case keychain

    var errorDescription: String? {
        "Couldn't save the token in your keychain. Unlock your keychain and try again."
    }
}
