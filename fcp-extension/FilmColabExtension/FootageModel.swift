import Foundation
import FilmColabKit

/// The Footage tab's state (issue #607): the clips that belong to the open
/// project, filed under its scenes. Clips are read by `TakesModel`; matching
/// them to the whole script happens here, off the main thread.
@MainActor
final class FootageModel: ObservableObject {
    @Published private(set) var sort: FootageSort?
    /// What to keep of each clip (issue #609)
    @Published private(set) var plan: TrimPlan?
    @Published private(set) var library = FootageLibrary()
    /// Clips that recorded the same moment on different cameras (issue #611)
    @Published private(set) var angles: [AngleGroup] = []
    /// The scene each clip seems to be about, for clips that say no script line
    @Published private(set) var suggestions: [String: SceneSuggestion] = [:]
    /// Why little or nothing was filed, to say what to do next
    @Published private(set) var advice: FootageAdvice = .none
    /// Clips placed by a shot number in their name or by Stanley (epic #674)
    @Published private(set) var guesses: [String: ClipGuess] = [:]
    /// Where a clip with nothing said in it seems to belong, by when it was filmed (issue #616)
    @Published private(set) var timeSuggestions: [String: TimeSuggestion] = [:]
    /// Set by the panel once signed in, to send the summary for the Edit page (issue #615)
    var summaryClient: FilmColabClient?
    private var summaryTask: Task<Void, Never>?
    private var sentSummary: FootageSummary?
    /// Clips that open with a spoken slate, "scene three, take two" (issue #617)
    @Published private(set) var slates: [String: SpokenSlate] = [:]
    /// The Final Cut project last dropped on the tab, checked against the story (issue #614)
    @Published private(set) var timelineCheck: TimelineCheck?
    /// What a refined cut of that project would take out (issue #707)
    @Published private(set) var refineChanges: [RefineChange] = []
    /// The changes left on, by id; a new drop turns them all on
    @Published var usingRefine: Set<String> = []
    /// What came of lining the Script tab up with that project
    @Published private(set) var followMessage: String?
    private var timeline: DroppedTimeline?
    private var targetSeconds: Int?
    private var followClient: FilmColabClient?
    private var isFollowing = false
    /// The shot starts last lined up, so the same ones are not sent twice
    private var followed: [Int: Double]?
    /// Stanley is reading the clips: how many of how many are done
    @Published private(set) var briefing: (done: Int, of: Int)?
    /// What happened the last time Stanley read the clips
    @Published var briefMessage: String?
    /// Stills are being taken from silent clips before Stanley is asked (issue #678)
    @Published private(set) var takingPictures: (done: Int, of: Int)?
    /// Clips with stills, waiting for the person to see the cost and send them
    @Published private(set) var pendingAsk: PendingAsk?

    /// A brief with pictures that has not been sent yet.
    struct PendingAsk {
        let storyboardID: Int
        let clips: [ClipForBrief]
        /// What will be sent and what it will cost, in words
        let line: String
    }

    /// Drafting a story from the footage (issue #680)
    @Published private(set) var storyStep: StoryStep = .idle
    /// The draft the editor is looking over; they can rename scenes and take selects out
    @Published var storyDraft: StoryDraft?
    @Published private(set) var storyShapes: [StoryShape] = []
    /// The shape to follow; nil lets Stanley choose
    @Published var storyShapeID: String?
    /// Set once a story is written, so the next outline files its silent clips
    private var fileStoryClips = false

    enum StoryStep {
        case idle
        case costing
        case confirm(String)
        case drafting
        case review
        case writing
        case written(String)
        case failed(String)
    }

    /// Looking for what still needs filming (issue #705)
    @Published private(set) var gapStep: GapStep = .idle
    @Published private(set) var gaps: [FootageGap] = []
    /// The gaps ticked to become pickup shots, by id
    @Published var keptGaps: Set<String> = []

    enum GapStep {
        case idle
        case costing
        case confirm(String)
        case finding
        case review
        case adding
        case added(String)
        case failed(String)
    }

    /// Stanley's picks of the best take of lines said more than once (issue #679)
    @Published private(set) var takeStep: TakeStep = .idle
    @Published private(set) var takeSuggestions: [BestTakeSuggestion] = []
    /// The picks ticked to use, by line key
    @Published var usePicks: Set<String> = []

    enum TakeStep {
        case idle
        case asking
        case review
        case done(String)
        case failed(String)
    }

    /// What each camera's angle is called in Final Cut (issue #612), for every project
    @Published private(set) var angleNames = FootageModel.savedAngleNames()

    private static let angleNamesKey = "footageAngleNames"

    private static func savedAngleNames() -> AngleNames {
        guard let data = UserDefaults.standard.data(forKey: angleNamesKey),
              let names = try? JSONDecoder().decode(AngleNames.self, from: data) else { return AngleNames() }
        return names
    }

    /// Calls a camera's angle something else; an empty name goes back to its own.
    func rename(_ role: CameraRole, to name: String) {
        angleNames.rename(role, to: name)
        if let data = try? JSONEncoder().encode(angleNames) {
            UserDefaults.standard.set(data, forKey: Self.angleNamesKey)
        }
    }

    /// The cameras that have a clip in a group of angles, main camera first.
    var angleRoles: [CameraRole] {
        var found = Set<CameraRole>()
        for group in angles {
            for member in group.members { found.insert(member.role) }
        }
        return CameraRole.allCases.filter { found.contains($0) }
    }

    private var storyboardID: Int?
    private var transcripts: [Transcript] = []
    private var outline: StoryboardOutline?
    private var clips: [ClipMatch] = []
    private var generation = 0
    private let store = FootageStore()

    /// Shows a project's own clips.
    func open(_ id: Int) {
        guard storyboardID != id else { return }
        storyboardID = id
        library = store.load(id)
        clips = []
        angles = []
        suggestions = [:]
        guesses = [:]
        slates = [:]
        timeSuggestions = [:]
        summaryTask?.cancel()
        sentSummary = nil
        timeline = nil
        timelineCheck = nil
        refineChanges = []
        usingRefine = []
        followMessage = nil
        briefing = nil
        briefMessage = nil
        takingPictures = nil
        pendingAsk = nil
        storyStep = .idle
        storyDraft = nil
        fileStoryClips = false
        gapStep = .idle
        gaps = []
        keptGaps = []
        takeStep = .idle
        takeSuggestions = []
        usePicks = []
        advice = .none
        sort = nil
        plan = nil
    }

    /// Adds clips (or folders of clips) to this project and has them read.
    func add(_ urls: [URL], reading takes: TakesModel, sourceStarts: [String: Double] = [:], eventName: String? = nil) {
        let files = urls.flatMap { TakesModel.clips(in: $0) }
        guard !files.isEmpty else { return }
        library.add(files.map(\.path))
        if let eventName, !eventName.isEmpty { library.eventName = eventName }
        save()
        takes.add(files, sourceStarts: sourceStarts)
        rematch()
    }

    /// Keeps this take of its line instead of the last complete one (issue #609).
    func keep(_ mark: TrimMark, in path: String) {
        guard let shotID = mark.shotID, let lineIndex = mark.lineIndex else { return }
        // A mark copied from the lead camera is chosen on the lead camera's clip
        if let lead = mark.fromAngle {
            guard let group = group(of: path), let mine = group.member(path), let theirs = group.member(lead) else {
                return
            }
            let shift = mine.start - theirs.start
            let span = TimeSpan(start: mark.span.start + shift, end: mark.span.end + shift)
            keep(TrimMark(kind: mark.kind, span: span, shotID: shotID, lineIndex: lineIndex, line: mark.line), in: lead)
            return
        }
        // A mark's start may have been cut back or widened: the take is the one that holds it
        let take = clips.first { $0.path == path }?.takes.first {
            $0.shotID == shotID && $0.lineIndex == lineIndex
                && $0.take.start <= mark.span.end && mark.span.start <= $0.take.end
        }
        guard let take else { return }
        library.keep(KeeperChoice(path: path, start: take.take.start), for: lineKey(shotID: shotID, lineIndex: lineIndex))
        save()
        resort()
    }

    /// A Final Cut project was dropped on the tab: trace its clips to the
    /// story, and line the Script tab up with it.
    func check(_ dropped: DroppedTimeline, reading takes: TakesModel, targetSeconds: Int?, client: FilmColabClient?) {
        // Its clips join the project's footage, so they are read and sorted too
        let known = Set(library.paths)
        var seen = Set<String>()
        let fresh = dropped.pieces.map(\.path).filter { !known.contains($0) && seen.insert($0).inserted }
        timeline = dropped
        self.targetSeconds = targetSeconds
        followClient = client
        followed = nil
        followMessage = nil
        if !fresh.isEmpty {
            add(fresh.map { URL(fileURLWithPath: $0) }, reading: takes)
        }
        recheck()
    }

    /// Puts the dropped project's check away.
    func closeTimelineCheck() {
        timeline = nil
        timelineCheck = nil
        refineChanges = []
        usingRefine = []
        followMessage = nil
        followed = nil
    }

    /// Sends the tab's numbers to FilmColab a few seconds after they settle,
    /// so the Edit page shows them on any device. Only numbers are sent.
    private func scheduleSummary() {
        guard let client = summaryClient, let storyboardID, let sort, let outline, sort.clipCount > 0 else { return }
        let summary = footageSummary(sort: sort, plan: plan, outline: outline)
        guard summary != sentSummary else { return }
        summaryTask?.cancel()
        summaryTask = Task {
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            guard !Task.isCancelled, self.storyboardID == storyboardID else { return }
            // Someone who can only view the project is refused, and nothing is lost by that
            if (try? await client.sendFootageSummary(storyboardID: storyboardID, summary: summary)) != nil {
                sentSummary = summary
            }
        }
    }

    /// Every way a clip was placed that is not its words: by hand, its slate, its name or Stanley.
    private var placements: [String: ClipAssignment] {
        var placed = library.assignments.merging(guesses.mapValues(\.assignment)) { byHand, _ in byHand }
        if let outline {
            placed = placed.merging(slateAssignments(slates, outline: outline)) { byHand, _ in byHand }
        }
        return placed
    }

    private func recheck() {
        guard let timeline, let outline, let plan else {
            timelineCheck = nil
            return
        }
        timelineCheck = checkTimeline(timeline, outline: outline, plan: plan, assignments: placements,
                                      targetSeconds: targetSeconds)
        // Changes found as more clips are read start on; ones turned off stay off
        let found = FilmColabKit.refineChanges(timeline, records: transcripts, plan: plan)
        let before = Set(refineChanges.map(\.id))
        usingRefine = usingRefine.intersection(found.map(\.id)).union(found.map(\.id).filter { !before.contains($0) })
        refineChanges = found
        // More is found as the project's clips are read, so the starts are sent again when they change
        if timelineCheck?.shotStarts != followed { follow() }
    }

    /// Sends the shot starts found in the dropped project, so the Script tab
    /// follows the real cut (issue #390). Starts tapped by hand are kept.
    private func follow() {
        guard !isFollowing, let client = followClient, let storyboardID, let name = timeline?.name, !name.isEmpty,
              let found = timelineCheck?.shotStarts, !found.isEmpty else { return }
        let sent = library.sentStarts(for: name)
        isFollowing = true
        Task {
            defer {
                isFollowing = false
                if self.storyboardID == storyboardID, timeline?.name == name, let now = timelineCheck?.shotStarts,
                   now != found, followed == found {
                    follow()
                }
            }
            do {
                let existing = try await client.sequenceStarts(storyboardID: storyboardID, sequence: name)
                let pins = startsToPin(found: found, existing: existing, sent: sent)
                for (shotID, start) in pins {
                    try await client.pinSequenceStart(storyboardID: storyboardID, cardID: shotID, sequence: name,
                                                      seconds: start)
                }
                guard self.storyboardID == storyboardID else { return }
                library.keep(sentStarts: pins, for: name)
                save()
                followed = found
                let kept = found.keys.filter { existing[$0] != nil && pins[$0] == nil && sent[$0] == nil }.count
                var message = pins.isEmpty ? "The Script tab already follows this cut."
                    : "The Script tab now follows this cut: \(countOf(pins.count, "shot start")) set."
                if kept > 0 { message += " \(countOf(kept, "start")) you tapped by hand \(kept == 1 ? "was" : "were") kept." }
                followMessage = message
            } catch {
                followed = found
                followMessage = "Couldn't line the Script tab up with this cut: "
                    + ((error as? LocalizedError)?.errorDescription ?? "try dropping the project again.")
            }
        }
    }

    /// The group of angles a clip is in, if it is in one.
    func group(of path: String) -> AngleGroup? {
        angles.first { $0.member(path) != nil }
    }

    /// The marks and scene keywords as FCPXML for Final Cut's browser
    /// (issues #608 and #610). Nil until there is something to send.
    func fcpxml(named projectTitle: String) -> String? {
        guard let sort, let outline, sort.clipCount > 0 else { return nil }
        let wanted = Set(library.paths)
        let marked = markedClips(sort: sort, plan: plan, records: transcripts.filter { wanted.contains($0.path) },
                                 outline: outline, notes: (library.briefs ?? [:]).mapValues(\.summary),
                                 groups: angles, names: angleNames)
        guard !marked.isEmpty else { return nil }
        return footageFCPXML(eventName: library.eventName ?? "\(projectTitle) footage", clips: marked)
    }

    /// One multicam clip for each group of angles (issue #612). Nil when no
    /// clips recorded the same moment.
    func multicamFCPXML(named projectTitle: String) -> String? {
        guard !angles.isEmpty else { return nil }
        let wanted = Set(library.paths)
        return FilmColabKit.multicamFCPXML(eventName: library.eventName ?? "\(projectTitle) footage", groups: angles,
                                           records: transcripts.filter { wanted.contains($0.path) },
                                           scenes: groupScenes, names: angleNames)
    }

    /// The scene each group of angles is filed under.
    private var groupScenes: [String: String] {
        guard let sort, let outline else { return [:] }
        return angleGroupScenes(angles, sort: sort, outline: outline)
    }

    /// The keepers in script order (issue #613). Nil until a clip is sorted.
    var cut: RoughCut? {
        guard let plan, let outline else { return nil }
        let wanted = Set(library.paths)
        // A clip placed by its name or by Stanley fills its shot too, until it is filed by hand
        let placed = placements
        let made = roughCut(outline: outline, plan: plan, records: transcripts.filter { wanted.contains($0.path) },
                            assignments: placed)
        return made.hasFootage ? made : nil
    }

    /// Each scene's story beats, for the rough cut's markers.
    private var sceneBeats: [Int: [String]] {
        var beats: [Int: [String]] = [:]
        for scene in outline?.scenes ?? [] where !(scene.beats ?? []).isEmpty { beats[scene.id] = scene.beats }
        return beats
    }

    /// The story's beats with the footage each has. Empty when the script has no beats.
    var beats: [BeatStatus] {
        guard let sort else { return [] }
        return beatStatuses(sort: sort, plan: plan)
    }

    /// The rough cut as a new Final Cut project.
    func roughCutFCPXML(named projectTitle: String) -> String? {
        guard let cut else { return nil }
        let wanted = Set(library.paths)
        return FilmColabKit.roughCutFCPXML(name: "\(projectTitle) rough cut",
                                           eventName: library.eventName ?? "\(projectTitle) footage", cut: cut,
                                           records: transcripts.filter { wanted.contains($0.path) },
                                           beats: sceneBeats, groups: angles, groupScenes: groupScenes,
                                           names: angleNames)
    }

    /// The dropped project with the changes left on taken out (issue #707).
    var refined: RefinedCut? {
        guard let timeline, let outline, let plan else { return nil }
        return refinedCut(timeline, changes: refineChanges, using: usingRefine, outline: outline, plan: plan,
                          assignments: placements)
    }

    var refineTarget: Int? { targetSeconds }
    var outlineForRefine: StoryboardOutline { outline ?? StoryboardOutline(scenes: []) }

    /// Turns every change of one kind on or off.
    func useRefine(_ kind: RefineKind, _ on: Bool) {
        let ids = refineChanges.filter { $0.kind == kind }.map(\.id)
        if on { usingRefine.formUnion(ids) } else { usingRefine.subtract(ids) }
    }

    func refinedCutFCPXML(named projectTitle: String) -> String? {
        guard let refined, !refined.pieces.isEmpty else { return nil }
        let wanted = Set(refined.pieces.map(\.path) + refined.connected.map(\.path))
        return FilmColabKit.refinedCutFCPXML(refined, name: "\(refined.name) refined",
                                             eventName: library.eventName ?? "\(projectTitle) footage",
                                             records: transcripts.filter { wanted.contains($0.path) })
    }

    /// The clips read so far, or the script, changed.
    func update(transcripts: [Transcript], outline: StoryboardOutline?) {
        self.transcripts = transcripts
        self.outline = outline
        if fileStoryClips, let outline {
            // Silent clips named on the new shots' `// Clip:` lines go under them (issue #680)
            fileStoryClips = false
            for (path, assignment) in storyFiling(outline: outline, records: transcripts)
            where library.paths.contains(path) && library.assignments[path] == nil {
                library.assign(path, to: assignment)
            }
            save()
        }
        rematch()
    }

    /// Files a clip under a scene or shot by hand; nil lets its words decide.
    func file(_ path: String, under assignment: ClipAssignment?) {
        library.assign(path, to: assignment)
        save()
        resort()
    }

    /// Takes a clip out of this project. Its transcript is kept for the Takes tab.
    func remove(_ path: String) {
        library.remove(path)
        save()
        clips.removeAll { $0.path == path }
        resort()
    }

    /// What Stanley made of a clip: its summary, scene and reason.
    func brief(of path: String) -> ClipBrief? {
        library.briefs?[path]
    }

    /// Clips Stanley has not read yet that have been read on this Mac.
    var unbriefedCount: Int {
        let read = Set(transcripts.map(\.path))
        return library.paths.filter { read.contains($0) && library.briefs?[$0] == nil }.count
    }

    /// Files every clip Stanley or the pictures placed where they placed it, as if by hand.
    func acceptStanleysGuesses() {
        for (path, guess) in guesses where guess.source == .stanley || guess.source == .pictures {
            library.assign(path, to: guess.assignment)
        }
        save()
        resort()
    }

    /// Asks Stanley about the clips he has not read (or all of them, to read
    /// them again). Clips with hardly a word in them, such as B-roll, get a
    /// few small stills taken on this Mac first (issue #678): then the cost
    /// is shown and nothing is sent until the person agrees. With no AI model
    /// connected, this Mac labels those stills itself instead.
    func askStanley(client: FilmColabClient, storyboardID: Int) {
        guard briefing == nil, takingPictures == nil, pendingAsk == nil, self.storyboardID == storyboardID else { return }
        let wanted = Set(library.paths)
        let mine = transcripts.filter { wanted.contains($0.path) }
        let fresh = mine.filter { library.briefs?[$0.path] == nil }
        let chosen = fresh.isEmpty ? mine : fresh
        let clips = chosen.map(ClipForBrief.from)
        guard !clips.isEmpty else { return }
        let silent = chosen.filter(wantsPictures)
        briefMessage = nil
        guard !silent.isEmpty else {
            send(clips, client: client, storyboardID: storyboardID)
            return
        }
        takingPictures = (0, silent.count)
        Task {
            var stills: [String: [Still]] = [:]
            for (index, record) in silent.enumerated() {
                let found = await FrameGrabber.stills(of: record.path, at: stillTimes(duration: record.duration))
                guard self.storyboardID == storyboardID else { return }
                if !found.isEmpty { stills[record.path] = found }
                takingPictures = (index + 1, silent.count)
            }
            let framed = clips.map { $0.with(frames: (stills[$0.key] ?? []).map(\.frame)) }
            var cost = 0
            var model: String?
            var connected = true
            var failure: String?
            for batch in briefBatches(framed) {
                do {
                    let estimate = try await client.footageBriefEstimate(storyboardID: storyboardID, clips: batch)
                    guard estimate.connected else {
                        connected = false
                        break
                    }
                    cost += estimate.estimateMicrodollars ?? 0
                    model = estimate.modelLabel ?? model
                } catch {
                    failure = (error as? LocalizedError)?.errorDescription ?? "Couldn't work out what this would cost. Try again."
                    break
                }
            }
            guard self.storyboardID == storyboardID else { return }
            if !connected {
                await labelOnThisMac(stills, storyboardID: storyboardID)
                return
            }
            takingPictures = nil
            if let failure {
                briefMessage = failure
            } else if stills.isEmpty {
                // No picture could be taken: the words go as they always have
                send(clips, client: client, storyboardID: storyboardID)
            } else {
                pendingAsk = PendingAsk(storyboardID: storyboardID, clips: framed,
                                        line: askLine(clips: framed, microdollars: cost, modelLabel: model))
            }
        }
    }

    /// Sends the clips and stills the person has seen the cost of.
    func sendPendingAsk(client: FilmColabClient) {
        guard let ask = pendingAsk, ask.storyboardID == storyboardID else { return }
        pendingAsk = nil
        send(ask.clips, client: client, storyboardID: ask.storyboardID)
    }

    func cancelPendingAsk() {
        pendingAsk = nil
    }

    /// With no AI model connected: what this Mac's own labels make of the
    /// stills, kept as each silent clip's summary and guess.
    private func labelOnThisMac(_ stills: [String: [Still]], storyboardID: Int) async {
        guard let outline else {
            takingPictures = nil
            return
        }
        let images = stills.mapValues { $0.map(\.image) }
        let labels = await Task.detached(priority: .userInitiated) {
            images.mapValues { FrameGrabber.labels(of: $0) }
        }.value
        guard self.storyboardID == storyboardID else { return }
        var found: [String: ClipBrief] = [:]
        for (path, seen) in labels {
            // A brief from Stanley says more than labels do: it is kept
            if let kept = library.briefs?[path], kept.onDevice != true { continue }
            if let brief = pictureLabelBrief(labels: seen, outline: outline) { found[path] = brief }
        }
        takingPictures = nil
        if !found.isEmpty {
            library.keep(briefs: found)
            save()
            resort()
        }
        let what = found.count == 1 ? "1 silent clip" : "\(found.count) silent clips"
        briefMessage = "No AI model is connected, so this Mac looked at the pictures of \(what) itself. "
            + "Connect one on the AI settings page for better summaries and guesses."
    }

    /// Sends the clips to the person's own AI model, a batch at a time, and
    /// keeps each clip's summary and scene. Words leave the Mac, and stills
    /// only when the person agreed to send them.
    private func send(_ clips: [ClipForBrief], client: FilmColabClient, storyboardID: Int) {
        guard !clips.isEmpty else { return }
        briefing = (0, clips.count)
        briefMessage = nil
        let pictures = clips.reduce(0) { $0 + $1.frames.count }
        Task {
            var cost = 0
            var model: String?
            var failure: String?
            for batch in briefBatches(clips) {
                do {
                    let reply = try await client.footageBrief(storyboardID: storyboardID, clips: batch)
                    var found: [String: ClipBrief] = [:]
                    for answer in reply.clips { found[answer.key] = answer.brief }
                    guard self.storyboardID == storyboardID else { return }
                    library.keep(briefs: found)
                    save()
                    cost += reply.costMicrodollars ?? 0
                    model = reply.modelLabel ?? model
                    briefing = (min((briefing?.done ?? 0) + batch.count, clips.count), clips.count)
                    resort()
                } catch {
                    failure = (error as? LocalizedError)?.errorDescription ?? "Stanley couldn't read the clips. Try again."
                    break
                }
            }
            guard self.storyboardID == storyboardID else { return }
            briefing = nil
            if let failure {
                briefMessage = failure
            } else {
                let spent = cost > 0 ? String(format: " for about $%.3f", Double(cost) / 1_000_000) : ""
                let looked = pictures > 0 ? " and looked at \(pictures == 1 ? "1 picture" : "\(pictures) pictures")" : ""
                briefMessage = "Stanley read \(clips.count == 1 ? "1 clip" : "\(clips.count) clips")" + looked
                    + (model.map { " with \($0)" } ?? "") + spent + "."
            }
        }
    }

    // MARK: A story from the footage (issue #680)

    /// The project's clips as the story draft reads them, in the order filmed.
    private var storyClips: [StoryClip] {
        let wanted = Set(library.paths)
        let mine = transcripts.filter { wanted.contains($0.path) }.sorted { first, second in
            switch (first.recordedAt, second.recordedAt) {
            case let (a?, b?) where a != b: return a < b
            default: return first.clipName.localizedStandardCompare(second.clipName) == .orderedAscending
            }
        }
        return mine.map { StoryClip.from($0, brief: library.briefs?[$0.path]) }
    }

    func loadStoryShapes(client: FilmColabClient) {
        guard storyShapes.isEmpty else { return }
        Task { storyShapes = (try? await client.storyShapes()) ?? [] }
    }

    /// Asks what a draft would cost before anything is sent.
    func costStory(client: FilmColabClient, storyboardID: Int) {
        let clips = storyClips
        guard self.storyboardID == storyboardID, !clips.isEmpty else {
            storyStep = .failed("Add your clips to the Footage tab first, and let them be read.")
            return
        }
        let unread = clips.filter { $0.summary.isEmpty && $0.transcript.isEmpty }.count
        storyStep = .costing
        let shape = storyShapeID
        Task {
            do {
                let estimate = try await client.footageStoryEstimate(storyboardID: storyboardID,
                                                                     clips: Array(clips.prefix(60)), shape: shape)
                guard self.storyboardID == storyboardID else { return }
                guard estimate.connected else {
                    storyStep = .failed("Connect an AI model on the AI settings page to draft a story.")
                    return
                }
                var line = "Stanley will read \(clips.count == 1 ? "1 clip" : "\(min(clips.count, 60)) clips") and draft the story: "
                    + costText(microdollars: estimate.estimateMicrodollars ?? 0)
                    + (estimate.modelLabel.map { " with \($0)" } ?? "") + ", on your own key."
                if clips.count > 60 { line += " Only the first 60 clips filmed are read." }
                if unread > 0 {
                    line += " \(unread == 1 ? "1 silent clip has" : "\(unread) silent clips have") no summary yet: Ask Stanley first so he knows what is in them."
                }
                storyStep = .confirm(line)
            } catch {
                storyStep = .failed((error as? LocalizedError)?.errorDescription ?? "Couldn't work out the cost. Try again.")
            }
        }
    }

    /// Asks the person's own model for the draft. Nothing is written yet.
    func draftStory(client: FilmColabClient, storyboardID: Int) {
        let clips = Array(storyClips.prefix(60))
        guard self.storyboardID == storyboardID, !clips.isEmpty else { return }
        storyStep = .drafting
        let shape = storyShapeID
        Task {
            do {
                let draft = try await client.footageStory(storyboardID: storyboardID, clips: clips, shape: shape)
                guard self.storyboardID == storyboardID else { return }
                storyDraft = draft
                storyStep = .review
            } catch {
                storyStep = .failed((error as? LocalizedError)?.errorDescription ?? "Stanley couldn't draft the story. Try again.")
            }
        }
    }

    func removeSelect(_ selectID: String, fromScene index: Int) {
        guard var draft = storyDraft, draft.scenes.indices.contains(index) else { return }
        var scenes = draft.scenes
        scenes[index].selects.removeAll { $0.id == selectID }
        if scenes[index].selects.isEmpty { scenes.remove(at: index) }
        draft = StoryDraft(shape: draft.shape, scenes: scenes, unused: draft.unused, modelLabel: draft.modelLabel,
                           costMicrodollars: draft.costMicrodollars)
        storyDraft = draft
    }

    func removeScene(at index: Int) {
        guard let draft = storyDraft, draft.scenes.indices.contains(index) else { return }
        var scenes = draft.scenes
        scenes.remove(at: index)
        storyDraft = StoryDraft(shape: draft.shape, scenes: scenes, unused: draft.unused,
                                modelLabel: draft.modelLabel, costMicrodollars: draft.costMicrodollars)
    }

    /// Writes the kept scenes into the script, then has the outline loaded
    /// again so the new shots' clips are filed and the rough cut follows them.
    func writeStory(client: FilmColabClient, storyboardID: Int, placement: StoryPlacement,
                    reload: @escaping () -> Void) {
        guard let draft = storyDraft, !draft.scenes.isEmpty, self.storyboardID == storyboardID else { return }
        storyStep = .writing
        Task {
            do {
                try await client.applyStory(storyboardID: storyboardID, StoryApply(scenes: draft.scenes, mode: placement))
                guard self.storyboardID == storyboardID else { return }
                fileStoryClips = true
                storyDraft = nil
                let scenes = draft.scenes.count == 1 ? "1 scene" : "\(draft.scenes.count) scenes"
                storyStep = .written(placement == .replace
                    ? "The script is now the story: \(scenes). The old script is kept in the script's versions."
                    : "\(scenes) added after the script. Drag the rough cut into Final Cut to see it.")
                reload()
            } catch {
                storyStep = .failed((error as? LocalizedError)?.errorDescription ?? "Couldn't write the story. Try again.")
            }
        }
    }

    // MARK: Gaps in the footage (issue #705)

    /// Asks what a gap check would cost before anything is sent.
    func costGaps(client: FilmColabClient, storyboardID: Int) {
        let clips = Array(storyClips.prefix(60))
        guard self.storyboardID == storyboardID, !clips.isEmpty else {
            gapStep = .failed("Add your clips to the Footage tab first, and let them be read.")
            return
        }
        gapStep = .costing
        let shots = sort.map(shotClips(of:)) ?? []
        Task {
            do {
                let estimate = try await client.footageGapsEstimate(storyboardID: storyboardID, clips: clips, shots: shots)
                guard self.storyboardID == storyboardID else { return }
                guard estimate.connected else {
                    gapStep = .failed("Connect an AI model on the AI settings page to look for gaps.")
                    return
                }
                gapStep = .confirm("Stanley will compare the plan with \(clips.count == 1 ? "1 clip" : "\(clips.count) clips") and list what still needs filming: "
                    + costText(microdollars: estimate.estimateMicrodollars ?? 0)
                    + (estimate.modelLabel.map { " with \($0)" } ?? "") + ", on your own key.")
            } catch {
                gapStep = .failed((error as? LocalizedError)?.errorDescription ?? "Couldn't work out the cost. Try again.")
            }
        }
    }

    /// Asks the person's own model what is missing. Nothing is written yet.
    func findGaps(client: FilmColabClient, storyboardID: Int) {
        let clips = Array(storyClips.prefix(60))
        guard self.storyboardID == storyboardID, !clips.isEmpty else { return }
        gapStep = .finding
        let shots = sort.map(shotClips(of:)) ?? []
        Task {
            do {
                let reply = try await client.footageGaps(storyboardID: storyboardID, clips: clips, shots: shots)
                guard self.storyboardID == storyboardID else { return }
                gaps = reply.gaps
                keptGaps = Set(reply.gaps.map(\.id))
                gapStep = reply.gaps.isEmpty ? .added("Stanley found nothing missing. Your footage covers the plan.") : .review
            } catch {
                gapStep = .failed((error as? LocalizedError)?.errorDescription ?? "Stanley couldn't check the footage. Try again.")
            }
        }
    }

    /// Adds the ticked gaps as pickup shots, then has the outline loaded again.
    func addPickups(client: FilmColabClient, storyboardID: Int, reload: @escaping () -> Void) {
        let kept = gaps.filter { keptGaps.contains($0.id) }
        guard self.storyboardID == storyboardID, !kept.isEmpty else { return }
        gapStep = .adding
        Task {
            do {
                try await client.addPickups(storyboardID: storyboardID, gaps: kept)
                guard self.storyboardID == storyboardID else { return }
                gaps = []
                keptGaps = []
                gapStep = .added("\(kept.count == 1 ? "1 pickup shot" : "\(kept.count) pickup shots") added. They are on the Shoot page, each with why it's needed.")
                reload()
            } catch {
                gapStep = .failed((error as? LocalizedError)?.errorDescription ?? "Couldn't add the pickup shots. Try again.")
            }
        }
    }

    func resetGaps() {
        gapStep = .idle
        gaps = []
        keptGaps = []
    }

    // MARK: The best take by delivery (issue #679)

    /// Whether a line's keeper was chosen by hand.
    func isChosenByHand(_ key: String) -> Bool {
        library.keepers?[key] != nil
    }

    /// Asks Stanley which take of each line said more than once sounds best.
    func askBestTakes(client: FilmColabClient, storyboardID: Int) {
        guard self.storyboardID == storyboardID, let plan else { return }
        let lines = linesToCompare(plan: plan, records: transcripts)
        guard !lines.isEmpty else {
            takeStep = .failed("No line has been said in full more than once, so there is nothing to compare.")
            return
        }
        takeStep = .asking
        Task {
            do {
                let reply = try await client.bestTakes(storyboardID: storyboardID, lines: lines)
                guard self.storyboardID == storyboardID else { return }
                takeSuggestions = FilmColabKit.suggestions(from: reply.picks, lines: lines)
                usePicks = Set(takeSuggestions.filter { !$0.agrees && !isChosenByHand($0.key) }.map(\.id))
                takeStep = .review
            } catch {
                takeStep = .failed((error as? LocalizedError)?.errorDescription ?? "Stanley couldn't compare the takes. Try again.")
            }
        }
    }

    /// Keeps each ticked pick, as if it had been chosen by hand.
    func usePickedTakes() {
        let chosen = takeSuggestions.filter { usePicks.contains($0.id) }
        for suggestion in chosen { keep(suggestion.mark, in: suggestion.path) }
        takeStep = .done(chosen.isEmpty ? "Nothing changed: the keepers stay as they were."
            : "\(chosen.count == 1 ? "1 line now keeps" : "\(chosen.count) lines now keep") Stanley's pick. Change any of them by hand in the Takes tab.")
        takeSuggestions = []
        usePicks = []
    }

    func resetBestTakes() {
        takeStep = .idle
        takeSuggestions = []
        usePicks = []
    }

    /// Back to the start: the draft is dropped.
    func resetStory() {
        storyStep = .idle
        storyDraft = nil
    }

    private func save() {
        if let storyboardID { store.save(library, for: storyboardID) }
    }

    /// Files the matched clips again and marks them up, off the main thread:
    /// after matching, and after a clip is filed or a keeper chosen by hand.
    private func resort() {
        guard let outline else { return }
        let wanted = Set(library.paths)
        let mine = transcripts.filter { wanted.contains($0.path) }
        let matched = clips
        let assignments = library.assignments
        let keepers = library.keepers ?? [:]
        let briefs = library.briefs ?? [:]
        let groups = angles
        generation += 1
        let current = generation
        Task.detached(priority: .userInitiated) {
            let shared = shareTakes(matched, groups: groups)
            let guessed = clipGuesses(shared.forSort, outline: outline, briefs: briefs)
            let slated = spokenSlates(in: mine, outline: outline)
            let sorted = sortFootage(shared.forSort, outline: outline, assignments: assignments, guesses: guessed,
                                     slates: slateAssignments(slated, outline: outline))
            let marked = markSlates(shareMarks(Trimmer().plan(clips: shared.forTrim, transcripts: mine, choices: keepers),
                                               groups: groups), slates: slated)
            let advised = footageAdvice(sort: sorted, records: mine, outline: outline)
            let timed = suggestByFilmingTime(sort: sorted, records: mine, outline: outline)
            await MainActor.run { [weak self] in
                guard let self, self.generation == current else { return }
                self.advice = advised
                self.guesses = guessed
                self.slates = slated
                self.timeSuggestions = timed
                self.sort = sorted
                self.plan = marked
                self.recheck()
                self.scheduleSummary()
            }
        }
    }

    private func rematch() {
        guard let outline else {
            sort = nil
            plan = nil
            return
        }
        let wanted = Set(library.paths)
        let mine = transcripts.filter { wanted.contains($0.path) }
        let assignments = library.assignments
        let keepers = library.keepers ?? [:]
        let briefs = library.briefs ?? [:]
        generation += 1
        let current = generation
        Task.detached(priority: .userInitiated) {
            let matched = FootageMatcher().match(mine, to: outline)
            let groups = AngleFinder().groups(mine)
            let shared = shareTakes(matched, groups: groups)
            let guessed = clipGuesses(shared.forSort, outline: outline, briefs: briefs)
            let slated = spokenSlates(in: mine, outline: outline)
            let sorted = sortFootage(shared.forSort, outline: outline, assignments: assignments, guesses: guessed,
                                     slates: slateAssignments(slated, outline: outline))
            let marked = markSlates(shareMarks(Trimmer().plan(clips: shared.forTrim, transcripts: mine, choices: keepers),
                                               groups: groups), slates: slated)
            let suggested = suggestScenes(for: mine, outline: outline)
            let advised = footageAdvice(sort: sorted, records: mine, outline: outline)
            let timed = suggestByFilmingTime(sort: sorted, records: mine, outline: outline)
            await MainActor.run { [weak self] in
                guard let self, self.generation == current else { return }
                self.suggestions = suggested
                self.advice = advised
                self.guesses = guessed
                self.slates = slated
                self.angles = groups
                self.clips = matched
                self.timeSuggestions = timed
                self.sort = sorted
                self.plan = marked
                self.recheck()
                self.scheduleSummary()
            }
        }
    }
}

/// Each project's footage library as a JSON file in Application Support.
struct FootageStore {
    private func file(for storyboardID: Int) -> URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        let folder = base.appendingPathComponent("Footage", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent("\(storyboardID).json")
    }

    func load(_ storyboardID: Int) -> FootageLibrary {
        guard let file = file(for: storyboardID), let data = try? Data(contentsOf: file),
              let library = try? JSONDecoder().decode(FootageLibrary.self, from: data) else {
            return FootageLibrary()
        }
        return library
    }

    func save(_ library: FootageLibrary, for storyboardID: Int) {
        guard let file = file(for: storyboardID), let data = try? JSONEncoder().encode(library) else { return }
        try? data.write(to: file, options: .atomic)
    }
}
