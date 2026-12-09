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

    private var client: FilmColabClient?
    private var loadTask: Task<Void, Never>?
    private let defaults = UserDefaults.standard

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
        guard client != nil else { return }
        refresh()
    }

    func closed() {
        loadTask?.cancel()
        isLoading = false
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
        let loaded = try await client.outline(of: storyboard.id)
        guard screen == .outline(storyboard) else { return }
        outline = loaded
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
