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
    @Published var tab: ProjectTab = ProjectTab(rawValue: UserDefaults.standard.string(forKey: "projectTab") ?? "") ?? .shots {
        didSet {
            defaults.set(tab.rawValue, forKey: "projectTab")
            showPage(for: tab)
        }
    }
    @Published private(set) var pairing: Pairing?
    @Published private(set) var isPairing = false
    @Published private(set) var pairingError: String?
    /// Markers (and later titles) the Script tab offers to drag into Final Cut (issue #384)
    @Published var hostDrop: HostDrop?
    /// The Takes tab (issue #391): clips transcribed on this Mac, the shot the
    /// Script tab has at the playhead, and a shot picked by hand instead
    let takes = TakesModel()
    /// The Footage tab (issue #607): this project's clips, filed under its scenes
    let footage = FootageModel()
    @Published private(set) var scriptShotID: Int?
    @Published private(set) var takesShotID: Int?
    @Published private(set) var statusChanges: [Int: String] = [:]

    /// The edit companion's Script tab and the teleprompter (issues #339, #340)
    let scriptPage = HostedPage()
    let teleprompterPage = HostedPage()
    /// Never shown: draws each shot's picture as the storyboard does and hands
    /// them over as images, so the Shots tab matches the storyboard
    private let thumbnailPage = HostedPage()
    /// Shots whose picture came from the storyboard's own drawing
    private var drawnThumbnails: Set<Int> = []
    private var lastCompanionSeconds: Double?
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
        footage.summaryClient = client
        timeline.onChange = { [weak self] state in
            guard let self, self.timelineState != state else { return }
            self.timelineState = state
            self.sendPlayheadToScript()
        }
        thumbnailPage.webView.frame = CGRect(x: 0, y: 0, width: 320, height: 180)
        thumbnailPage.onMessage = { [weak self] type, body in
            guard type == "thumbnail", let id = (body["id"] as? NSNumber)?.intValue,
                  let png = body["png"] as? String, let comma = png.firstIndex(of: ","),
                  let data = Data(base64Encoded: String(png[png.index(after: comma)...])),
                  let image = NSImage(data: data) else { return }
            self?.drawnThumbnails.insert(id)
            self?.thumbnails[id] = image
        }
        scriptPage.onMessage = { [weak self] type, body in
            if type == "seek", let seconds = (body["seconds"] as? NSNumber)?.doubleValue {
                self?.scriptSeeked(to: seconds)
            } else if type == "shot" {
                self?.scriptShotID = (body["id"] as? NSNumber)?.intValue
            } else if let drop = HostDrop(type: type, body: body) {
                self?.hostDrop = drop
            }
        }
        scriptPage.onLoaded = { [weak self] in
            self?.lastCompanionSeconds = nil
            self?.sendPlayheadToScript()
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
    // MARK: Script and teleprompter tabs (issues #339, #340)

    private var playheadMapper: PlayheadMapper? {
        guard isFollowing, let outline, let timelineMap else { return nil }
        return PlayheadMapper(outline: outline, map: timelineMap)
    }

    /// Loads the page for a tab the first time it is shown for this project.
    private func showPage(for tab: ProjectTab) {
        guard case .outline(let storyboard) = screen, let client else { return }
        switch tab {
        case .shots:
            break
        case .script, .takes:
            // The Takes tab learns the shot at the playhead from the Script page
            scriptPage.show(client.hostedPageURL("storyboards/\(storyboard.id)/companion"))
        case .footage:
            break
        case .teleprompter:
            teleprompterPage.show(client.hostedPageURL("storyboards/\(storyboard.id)/teleprompter"))
        }
    }

    /// Another Final Cut project than this project's export is open: the
    /// editor's real cut. Its playhead goes to the Script tab as it is, and
    /// the page lines shots up with it by the starts tapped there (issue #390).
    var isFollowingRealCut: Bool {
        !isFollowing && timelineMap != nil && timelineState.sequenceName != nil
    }

    /// Final Cut's playhead, on the companion's clock, while following.
    private func sendPlayheadToScript() {
        guard scriptPage.url != nil else { return }
        if let name = timelineState.sequenceName {
            let options = isFollowingRealCut ? "{realCut: true}" : "{}"
            scriptPage.run("window.FilmColabCompanion && FilmColabCompanion.setSequence(\(jsString(name)), \(options))")
        }
        let companion: Double
        if let mapper = playheadMapper, let seconds = timelineState.playheadSeconds,
           let converted = mapper.companionSeconds(fromExport: seconds) {
            companion = converted
        } else if isFollowingRealCut, let seconds = timelineState.playheadSeconds {
            companion = max(seconds, 0)
        } else {
            return
        }
        if let last = lastCompanionSeconds, abs(last - companion) < 0.04 { return }
        lastCompanionSeconds = companion
        scriptPage.run("window.FilmColabCompanion && FilmColabCompanion.setPlayhead(\(companion))")
    }

    /// A shot clicked or a time typed in the Script tab moves Final Cut's playhead.
    private func scriptSeeked(to seconds: Double) {
        if let mapper = playheadMapper, let target = mapper.exportSeconds(fromCompanion: seconds) {
            lastCompanionSeconds = seconds
            timeline.movePlayhead(toSeconds: target)
        } else if isFollowingRealCut {
            lastCompanionSeconds = seconds
            timeline.movePlayhead(toSeconds: max(seconds, 0))
        }
    }

    private func clearPages() {
        scriptPage.clear()
        teleprompterPage.clear()
        thumbnailPage.clear()
        drawnThumbnails = []
        lastCompanionSeconds = nil
        pairing = nil
        hostDrop = nil
        scriptShotID = nil
        takesShotID = nil
        statusChanges = [:]
    }

    // MARK: Takes (issue #391)

    /// The shot the Takes tab shows: one picked by hand, else the shot under
    /// the playhead.
    var takesShot: Shot? {
        guard let outline else { return nil }
        let shots = outline.scenes.flatMap(\.shots)
        for id in [takesShotID, currentCardID, scriptShotID].compactMap({ $0 }) {
            if let shot = shots.first(where: { $0.id == id }) { return shot }
        }
        return nil
    }

    func chooseTakesShot(_ id: Int?) {
        takesShotID = id
    }

    func takesStatus(of shot: Shot) -> String {
        statusChanges[shot.id] ?? shot.shotStatus ?? "planned"
    }

    /// Puts the shot down to be filmed again: a line isn't in any take.
    func markPickup(_ shot: Shot, in storyboard: StoryboardSummary) {
        guard let client else { return }
        statusChanges[shot.id] = "pickup"
        Task {
            do {
                try await client.setShotStatus(storyboardID: storyboard.id, cardID: shot.id, status: "pickup")
            } catch {
                statusChanges[shot.id] = nil
                show(error, doing: "Couldn't mark the shot. Try again.")
            }
        }
    }

    /// A Final Cut project was dropped on the Footage tab (issue #614).
    func checkTimeline(_ dropped: DroppedTimeline, in storyboard: StoryboardSummary, reading takes: TakesModel) {
        footage.check(dropped, reading: takes, targetSeconds: storyboard.targetSeconds, client: client)
    }

    /// Asks the person's own AI model what the project's clips are about (epic #674).
    func askStanleyAboutFootage(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.askStanley(client: client, storyboardID: storyboard.id)
    }

    // MARK: A story from the footage (issue #680)

    func loadStoryShapes() {
        guard let client else { return }
        footage.loadStoryShapes(client: client)
    }

    func costStory(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.costStory(client: client, storyboardID: storyboard.id)
    }

    func draftStory(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.draftStory(client: client, storyboardID: storyboard.id)
    }

    func writeStory(in storyboard: StoryboardSummary, placement: StoryPlacement) {
        guard let client else { return }
        footage.writeStory(client: client, storyboardID: storyboard.id, placement: placement) { [weak self] in
            self?.refresh()
        }
    }

    func costGaps(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.costGaps(client: client, storyboardID: storyboard.id)
    }

    func findGaps(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.findGaps(client: client, storyboardID: storyboard.id)
    }

    func addPickups(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.addPickups(client: client, storyboardID: storyboard.id) { [weak self] in
            self?.refresh()
        }
    }

    func askBestTakes(in storyboard: StoryboardSummary) {
        guard let client else { return }
        footage.askBestTakes(client: client, storyboardID: storyboard.id)
    }

    /// Sends the clips and pictures whose cost the person has just seen (issue #678).
    func sendPendingStanleyAsk() {
        guard let client else { return }
        footage.sendPendingAsk(client: client)
    }

    /// A take as a clip range, built here: the media is on this Mac.
    func dragProvider(forTake take: TakeMatch, in transcripts: [Transcript]) -> NSItemProvider {
        let transcript = transcripts.first { $0.path == take.path }
        let xml = takeFCPXML(take, clipDuration: transcript?.duration ?? take.end + 1,
                             frameRate: transcript?.frameRate ?? 25,
                             width: transcript?.width ?? 1920, height: transcript?.height ?? 1080,
                             sourceStart: transcript?.sourceStart ?? 0)
        let data = Data(xml.utf8)
        return fcpxmlItemProvider(named: take.clipName) { data }
    }

    /// The Footage tab's marks and scene keywords for Final Cut's browser
    /// (issues #608 and #610), built here: the media is on this Mac.
    func dragProvider(forFootageOf storyboard: StoryboardSummary) -> NSItemProvider {
        let data = footage.fcpxml(named: storyboard.title).map { Data($0.utf8) }
        return fcpxmlItemProvider(named: "\(storyboard.title) footage") {
            guard let data else { throw FilmColabError.empty }
            return data
        }
    }

    /// The rough cut (issue #613): a new project, so nothing of the
    /// editor's own is changed.
    func dragProvider(forRoughCutOf storyboard: StoryboardSummary) -> NSItemProvider {
        let data = footage.roughCutFCPXML(named: storyboard.title).map { Data($0.utf8) }
        return fcpxmlItemProvider(named: "\(storyboard.title) rough cut") {
            guard let data else { throw FilmColabError.empty }
            return data
        }
    }

    /// The dropped project, tightened, as a new project (issue #707).
    func dragProvider(forRefinedCutOf storyboard: StoryboardSummary) -> NSItemProvider {
        let data = footage.refinedCutFCPXML(named: storyboard.title).map { Data($0.utf8) }
        return fcpxmlItemProvider(named: "\(storyboard.title) refined cut") {
            guard let data else { throw FilmColabError.empty }
            return data
        }
    }

    /// A multicam clip for each group of angles (issue #612).
    func dragProvider(forMulticamOf storyboard: StoryboardSummary) -> NSItemProvider {
        let data = footage.multicamFCPXML(named: storyboard.title).map { Data($0.utf8) }
        return fcpxmlItemProvider(named: "\(storyboard.title) multicam") {
            guard let data else { throw FilmColabError.empty }
            return data
        }
    }

    // MARK: Pairing a phone (issue #341)

    func makePairing(for storyboard: StoryboardSummary) {
        guard let client else { return }
        isPairing = true
        pairing = nil
        pairingError = nil
        Task {
            do {
                pairing = try await client.pairing(for: storyboard.id)
            } catch {
                pairingError = (error as? LocalizedError)?.errorDescription
                    ?? "Couldn't make a pairing code. Try again."
            }
            isPairing = false
        }
    }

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

    /// The tile's drag: markers came with the message; a title is fetched on drop
    func dragProvider(for drop: HostDrop) -> NSItemProvider {
        if let data = drop.fcpxmlData {
            return fcpxmlItemProvider(named: drop.dragName) { data }
        }
        let client = client
        let storyboardID: Int? = {
            if case .outline(let storyboard) = screen { return storyboard.id }
            return nil
        }()
        return fcpxmlItemProvider(named: drop.dragName) { [weak self] in
            guard let client, let storyboardID else { throw FilmColabError.badToken }
            guard case .title(let text, let seconds) = drop else { throw FilmColabError.empty }
            do {
                return try await client.titleFCPXML(storyboardID: storyboardID, text: text, seconds: seconds)
            } catch {
                await self?.show(error)
                throw error
            }
        }
    }

    /// Scene chapters and B-roll and on-screen to-dos (issue #388), timed for
    /// the open real cut when there is one, else for the export.
    func dragProvider(forScriptMarkers storyboard: StoryboardSummary) -> NSItemProvider {
        let client = client
        let sequence = isFollowingRealCut ? timelineState.sequenceName : nil
        return fcpxmlItemProvider(named: "\(storyboard.title) markers") { [weak self] in
            guard let client else { throw FilmColabError.badToken }
            do {
                return try await client.scriptMarkersFCPXML(storyboardID: storyboard.id, sequence: sequence)
            } catch {
                await self?.show(error)
                throw error
            }
        }
    }

    /// The script's spoken lines as captions (issue #389), timed like the
    /// open real cut when there is one, else like the export.
    func dragProvider(forCaptions storyboard: StoryboardSummary) -> NSItemProvider {
        let client = client
        let sequence = isFollowingRealCut ? timelineState.sequenceName : nil
        return fcpxmlItemProvider(named: "\(storyboard.title) captions") { [weak self] in
            guard let client else { throw FilmColabError.badToken }
            do {
                return try await client.captionsFCPXML(storyboardID: storyboard.id, sequence: sequence)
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

    private func show(_ error: Error, doing fallback: String = "Couldn't drag that into Final Cut. Try again.") {
        errorMessage = (error as? LocalizedError)?.errorDescription ?? fallback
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
            self.footage.summaryClient = candidate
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
        footage.summaryClient = nil
        account = nil
        storyboards = []
        outline = nil
        timelineMap = nil
        thumbnails = [:]
        errorMessage = nil
        clearPages()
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
        clearPages()
        screen = .outline(storyboard)
        run { try await self.loadOutline(of: storyboard) }
    }

    func showStoryboards() {
        defaults.removeObject(forKey: Key.lastStoryboard)
        loadTask?.cancel()
        outline = nil
        clearPages()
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
        showPage(for: tab)
        sendPlayheadToScript()
        await loadThumbnails(for: loaded, of: storyboard, using: client)
    }

    private func loadThumbnails(for outline: StoryboardOutline, of storyboard: StoryboardSummary,
                                using client: FilmColabClient) async {
        // The storyboard's own drawings, made by its page out of sight. They
        // arrive one by one and replace the plain pictures fetched below, which
        // stand in until then and stay if the server has no such page yet.
        let page = client.hostedPageURL("storyboards/\(storyboard.id)/panel-thumbnails")
        if thumbnailPage.url == page { thumbnailPage.reload() } else { thumbnailPage.show(page) }
        for shot in outline.scenes.flatMap(\.shots) {
            if Task.isCancelled { return }
            if drawnThumbnails.contains(shot.id) { continue }
            guard let data = try? await client.thumbnail(storyboardID: storyboard.id, cardID: shot.id),
                  let image = NSImage(data: data) else { continue }
            if !drawnThumbnails.contains(shot.id) { thumbnails[shot.id] = image }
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

/// A Swift string as a JavaScript string literal.
func jsString(_ text: String) -> String {
    guard let data = try? JSONEncoder().encode(text), let literal = String(data: data, encoding: .utf8) else {
        return "\"\""
    }
    return literal
}
