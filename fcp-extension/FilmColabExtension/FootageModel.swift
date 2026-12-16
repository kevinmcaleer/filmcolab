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
                                 outline: outline)
        guard !marked.isEmpty else { return nil }
        return footageFCPXML(eventName: library.eventName ?? "\(projectTitle) footage", clips: marked)
    }

    /// The keepers in script order (issue #613). Nil until a clip is sorted.
    var cut: RoughCut? {
        guard let plan, let outline else { return nil }
        let wanted = Set(library.paths)
        let made = roughCut(outline: outline, plan: plan, records: transcripts.filter { wanted.contains($0.path) },
                            assignments: library.assignments)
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
                                           beats: sceneBeats)
    }

    /// The clips read so far, or the script, changed.
    func update(transcripts: [Transcript], outline: StoryboardOutline?) {
        self.transcripts = transcripts
        self.outline = outline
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
        let groups = angles
        generation += 1
        let current = generation
        Task.detached(priority: .userInitiated) {
            let shared = shareTakes(matched, groups: groups)
            let sorted = sortFootage(shared.forSort, outline: outline, assignments: assignments)
            let marked = shareMarks(Trimmer().plan(clips: shared.forTrim, transcripts: mine, choices: keepers),
                                    groups: groups)
            let advised = footageAdvice(sort: sorted, records: mine, outline: outline)
            await MainActor.run { [weak self] in
                guard let self, self.generation == current else { return }
                self.advice = advised
                self.sort = sorted
                self.plan = marked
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
        generation += 1
        let current = generation
        Task.detached(priority: .userInitiated) {
            let matched = FootageMatcher().match(mine, to: outline)
            let groups = AngleFinder().groups(mine)
            let shared = shareTakes(matched, groups: groups)
            let sorted = sortFootage(shared.forSort, outline: outline, assignments: assignments)
            let marked = shareMarks(Trimmer().plan(clips: shared.forTrim, transcripts: mine, choices: keepers),
                                    groups: groups)
            let suggested = suggestScenes(for: mine, outline: outline)
            let advised = footageAdvice(sort: sorted, records: mine, outline: outline)
            await MainActor.run { [weak self] in
                guard let self, self.generation == current else { return }
                self.suggestions = suggested
                self.advice = advised
                self.angles = groups
                self.clips = matched
                self.sort = sorted
                self.plan = marked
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
