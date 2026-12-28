import AppKit
import SwiftUI
import UniformTypeIdentifiers
import FilmColabKit

/// The Footage tab (issue #607): drop a whole Final Cut event in, and each
/// clip is filed under the scene and shots it covers. What matched nothing
/// waits in Unsorted to be filed by hand.
struct FootageTab: View {
    @ObservedObject var model: PanelModel
    @ObservedObject var takes: TakesModel
    @ObservedObject var footage: FootageModel
    let storyboard: StoryboardSummary
    @State private var isTargeted = false
    /// Scenes opened or folded by hand; the first three start open
    @State private var toggled: Set<Int> = []
    /// The story draft sheet is open (issue #680)
    @State private var showsStory = false
    /// The sheet of what still needs filming is open (issue #705)
    @State private var showsGaps = false
    /// The sheet of Stanley's best takes is open (issue #679)
    @State private var showsTakes = false

    var body: some View {
        dropZone
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        if let message = takes.errorMessage {
            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "exclamationmark.triangle")
                    .foregroundStyle(.orange)
                    .accessibilityHidden(true)
                Text(message)
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
        Divider()
        content
            .task(id: storyboard.id) {
                footage.open(storyboard.id)
                footage.update(transcripts: takes.transcripts, outline: model.outline)
            }
            .onChange(of: takes.transcripts) { transcripts in
                footage.update(transcripts: transcripts, outline: model.outline)
            }
            .onChange(of: model.outline) { outline in
                footage.update(transcripts: takes.transcripts, outline: outline)
            }
            .sheet(isPresented: $showsStory) {
                StoryDraftSheet(footage: footage,
                                onCost: { model.costStory(in: storyboard) },
                                onDraft: { model.draftStory(in: storyboard) },
                                onWrite: { model.writeStory(in: storyboard, placement: $0) },
                                onClose: { showsStory = false })
                    .onAppear { model.loadStoryShapes() }
            }
            .sheet(isPresented: $showsTakes) {
                BestTakesSheet(footage: footage,
                               onAsk: { model.askBestTakes(in: storyboard) },
                               onClose: { showsTakes = false })
            }
            .sheet(isPresented: $showsGaps) {
                GapsSheet(footage: footage, outline: model.outline,
                          onCost: { model.costGaps(in: storyboard) },
                          onFind: { model.findGaps(in: storyboard) },
                          onAdd: { model.addPickups(in: storyboard) },
                          onClose: { showsGaps = false })
            }
    }

    // MARK: Dropping an event in

    private var dropZone: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: "film")
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text("Drag an event or its clips here from the Final Cut browser. Clips are read on this Mac. Drop a project to check your cut against the script.")
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Button("Choose…", action: chooseClips)
                    .help("Choose clips, or the folder that holds them")
            }
            if let working = takes.working {
                ProgressView(value: Double(takes.batchDone), total: Double(max(takes.batchTotal, 1))) {
                    Text("Reading \(working) (\(min(takes.batchDone + 1, takes.batchTotal)) of \(takes.batchTotal))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 8).fill(isTargeted ? Color.accentColor.opacity(0.12) : Color.clear))
        .overlay(RoundedRectangle(cornerRadius: 8)
            .strokeBorder(isTargeted ? Color.accentColor : Color.secondary.opacity(0.5),
                          style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        .onDrop(of: [UTType.fileURL.identifier] + fcpxmlPasteboardTypes, isTargeted: $isTargeted, perform: accept)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Drop an event or clips here")
    }

    /// An event or clips from Final Cut's browser come as FCPXML naming their
    /// media; files and folders from Finder come as file URLs.
    private func accept(_ providers: [NSItemProvider]) -> Bool {
        var accepted = false
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                accepted = true
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url else { return }
                    Task { @MainActor in footage.add([url], reading: takes) }
                }
            } else if let type = fcpxmlPasteboardTypes.first(where: provider.hasItemConformingToTypeIdentifier) {
                accepted = true
                provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                    guard let data else { return }
                    let event = droppedEvent(inFCPXML: data)
                    // A project is checked against the story; an event or clips are only added
                    let dropped = droppedTimeline(fromFCPXML: String(data: data, encoding: .utf8) ?? "")
                    Task { @MainActor in
                        footage.add(event.urls, reading: takes, sourceStarts: event.sourceStarts, eventName: event.name)
                        if let dropped, !dropped.pieces.isEmpty {
                            model.checkTimeline(dropped, in: storyboard, reading: takes)
                        }
                    }
                }
            }
        }
        return accepted
    }

    /// The panel can only open what it was given: choosing the folder that
    /// holds an event's media gives it every clip inside.
    private func chooseClips() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.movie, .audio, .folder]
        panel.message = "Choose clips, or the folder that holds them"
        panel.prompt = "Add"
        if let folder = takes.needsAccessTo { panel.directoryURL = folder }
        guard panel.runModal() == .OK else { return }
        takes.accessGranted()
        takes.errorMessage = nil
        footage.add(panel.urls, reading: takes)
    }

    // MARK: The clips, scene by scene

    @ViewBuilder
    private var content: some View {
        if let sort = footage.sort, let outline = model.outline {
            if sort.clipCount == 0 {
                if takes.working == nil {
                    FootageSteps()
                } else {
                    EmptyMessage(title: "Reading your clips",
                                 detail: "Each clip is filed under the scene whose lines are said in it.")
                }
            } else {
                summary(sort)
                Divider()
                if let check = footage.timelineCheck {
                    TimelineCheckView(check: check, codes: shotCodes(of: outline), message: footage.followMessage,
                                      isReading: takes.working != nil) {
                        footage.closeTimelineCheck()
                    }
                    if !footage.refineChanges.isEmpty, let refined = footage.refined {
                        RefineBox(footage: footage, refined: refined) {
                            model.dragProvider(forRefinedCutOf: storyboard)
                        }
                    }
                    Divider()
                }
                if takes.working == nil, let text = adviceText(footage.advice) {
                    FootageAdviceBanner(text: text)
                    Divider()
                }
                if takes.working == nil, footage.briefing != nil || footage.briefMessage != nil
                    || footage.unbriefedCount > 0 || !sort.unsorted.isEmpty || stanleyGuessCount > 0 {
                    StanleyBar(footage: footage, guessCount: stanleyGuessCount,
                               onAsk: { model.askStanleyAboutFootage(in: storyboard) },
                               onSend: { model.sendPendingStanleyAsk() })
                    Divider()
                }
                if takes.working == nil, sort.clipCount > 0 {
                    StoryBar(onStory: { showsStory = true }, onGaps: { showsGaps = true }, onTakes: { showsTakes = true })
                    Divider()
                }
                let beats = footage.beats
                ScrollViewReader { proxy in
                VStack(spacing: 0) {
                if !beats.isEmpty {
                    StoryStrip(beats: beats) { beat in
                        // Open the beat's scene if it is folded, then go to it
                        if let index = sort.scenes.firstIndex(where: { $0.id == beat.sceneID }),
                           !isOpen(sort.scenes[index], at: index) {
                            if toggled.contains(beat.sceneID) { toggled.remove(beat.sceneID) } else { toggled.insert(beat.sceneID) }
                        }
                        withAnimation { proxy.scrollTo(beat.sceneID, anchor: .top) }
                    }
                    Divider()
                }
                List {
                    ForEach(Array(sort.scenes.enumerated()), id: \.element.id) { index, item in
                        if item.hasLines || !item.clips.isEmpty || !(item.scene.beats ?? []).isEmpty {
                            sceneSection(item, at: index, in: outline)
                        }
                    }
                    if !sort.unsorted.isEmpty {
                        Section {
                            ForEach(sort.unsorted) { clip in
                                clipRow(clip, detail: unsortedDetail(clip), byHand: false, shot: nil,
                                        in: outline, suggestion: suggestion(for: clip, in: outline))
                            }
                        } header: {
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Unsorted")
                                    .font(.callout.weight(.semibold))
                                Text("\(countOf(sort.unsorted.count, "clip")) with nothing from the script. Use File on a clip, or right-click it, to put it under a scene or shot. Name a clip with its shot number, such as 3.2, and it files itself.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .textCase(nil)
                        }
                    }
                }
                .listStyle(.inset)
                }
                }
                Divider()
                TrimLegend()
            }
        } else if model.outline == nil {
            EmptyMessage(title: "Loading the script", detail: nil)
        } else {
            EmptyMessage(title: "Sorting your clips", detail: nil)
        }
    }

    private func summary(_ sort: FootageSort) -> some View {
        HStack(spacing: 16) {
            FootageStat(value: formatPosition(Int(sort.filmedSeconds.rounded())),
                        label: "filmed, \(countOf(sort.clipCount, "clip"))")
            if let plan = footage.plan {
                FootageStat(value: formatPosition(Int(plan.keeperSeconds().rounded())), label: "keepers", tint: .green)
            }
            if let outline = model.outline {
                FootageStat(value: formatPosition(outline.totalSeconds), label: "script plan")
            }
            FootageStat(value: "\(sort.missingCount)",
                        label: sort.missingCount == 1 ? "shot not found" : "shots not found",
                        tint: sort.missingCount == 0 ? .green : .orange)
            if !sort.unsorted.isEmpty {
                FootageStat(value: "\(sort.unsorted.count)", label: "unsorted")
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 4) {
                DragBadge(title: "Marks", systemImage: "star.leadinghalf.filled",
                          explanation: "Drag this onto your event in the Final Cut sidebar. Keepers become Favourites, false starts, repeats and silence become Rejected, and each clip gets its scene as a keyword. Then choose Hide Rejected in the browser.",
                          label: "Drag the marks into Final Cut") {
                    model.dragProvider(forFootageOf: storyboard)
                }
                if let cut = footage.cut {
                    DragBadge(title: "Rough cut", systemImage: "film", explanation: roughCutHelp(cut),
                              label: "Drag the rough cut into Final Cut") {
                        model.dragProvider(forRoughCutOf: storyboard)
                    }
                }
                if !footage.angles.isEmpty {
                    HStack(spacing: 4) {
                        AngleNamesButton(footage: footage)
                        DragBadge(title: "Multicam", systemImage: "rectangle.split.2x2", explanation: multicamHelp,
                                  label: "Drag the multicam clips into Final Cut") {
                            model.dragProvider(forMulticamOf: storyboard)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    /// What dragging the multicam clips gives, with this project's own numbers.
    private var multicamHelp: String {
        let count = footage.angles.count
        return "Drag onto your event in Final Cut for \(count == 1 ? "a multicam clip" : "\(count) multicam clips"): the cameras that filmed the same moment, already lined up, named after the scene. The main camera is the one seen and heard until you switch angle. Your own clips are not changed."
    }

    /// What dragging the rough cut gives, with this project's own numbers.
    private func roughCutHelp(_ cut: RoughCut) -> String {
        var text = "Drag onto an event in Final Cut for a new project, \(formatPosition(Int(cut.seconds.rounded()))) long: the keeper of every line in script order, with a chapter marker on each scene. Your own projects are not changed."
        if cut.missingCount > 0 {
            text += " \(countOf(cut.missingCount, "shot")) with no footage \(cut.missingCount == 1 ? "is a gap" : "are gaps") with a to-do marker."
        }
        if cut.checkCount > 0 {
            text += " \(countOf(cut.checkCount, "take")) to check \(cut.checkCount == 1 ? "has" : "have") a to-do marker too."
        }
        return text
    }

    private func isOpen(_ item: SceneFootage, at index: Int) -> Bool {
        (index < 3) != toggled.contains(item.id)
    }

    @ViewBuilder
    private func sceneSection(_ item: SceneFootage, at index: Int, in outline: StoryboardOutline) -> some View {
        let open = isOpen(item, at: index)
        Section {
            if open {
                ForEach(item.clips) { row in
                    clipRow(row.clip, detail: detail(of: row, in: outline), byHand: row.byHand,
                            shot: row.shots.first, in: outline)
                }
                ForEach(item.missingShots) { shot in
                    MissingShotRow(model: model, shot: shot, storyboard: storyboard)
                }
            }
        } header: {
            Button {
                if toggled.contains(item.id) { toggled.remove(item.id) } else { toggled.insert(item.id) }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: open ? "chevron.down" : "chevron.right")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text(numberedTitle(of: item.scene, in: outline))
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(.primary)
                            ForEach(item.scene.beats ?? [], id: \.self) { beat in
                                BeatChip(name: beat, footage: beatFootage(of: item, plan: footage.plan).0)
                            }
                        }
                        Text(status(of: item))
                            .font(.caption)
                            .foregroundStyle(item.missingShots.isEmpty ? Color.secondary : Color.orange)
                    }
                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .textCase(nil)
            .accessibilityHint(open ? "Folds the scene" : "Opens the scene")
            .id(item.id)
        }
    }

    private func status(of item: SceneFootage) -> String {
        var parts = [countOf(item.clips.count, "clip")]
        if let plan = footage.plan, item.hasLines {
            let kept = plan.keeperSeconds(ofShots: Set(item.scene.shots.map(\.id)))
            parts.append("keepers \(formatPosition(Int(kept.rounded()))) of \(formatPosition(item.scene.seconds)) planned")
        }
        if item.allCovered {
            parts.append("all lines covered")
        } else if item.missingShots.count == 1, let shot = item.missingShots.first {
            parts.append("\(shot.title) not found")
        } else if !item.missingShots.isEmpty {
            parts.append("\(item.missingShots.count) shots not found")
        } else if item.hasLines {
            parts.append("some lines not said yet")
        }
        return parts.joined(separator: " · ")
    }

    /// Clips filed under a scene on Stanley's guess, waiting to be accepted.
    private var stanleyGuessCount: Int {
        footage.guesses.values.filter { $0.source == .stanley || $0.source == .pictures }.count
    }

    private func detail(of row: SceneClip, in outline: StoryboardOutline) -> String {
        var parts: [String] = []
        let codes = shotCodes(of: outline)
        if !row.shots.isEmpty {
            parts.append(row.shots.map { shot in codes[shot.id].map { "\($0) \(shot.title)" } ?? shot.title }
                .joined(separator: ", "))
        }
        if row.takeCount > 0 { parts.append(countOf(row.takeCount, "take")) }
        if row.byHand { parts.append("filed by hand") }
        switch row.guessedBy {
        case .name: parts.append("filed by its name")
        case .stanley: parts.append("Stanley's guess")
        case .pictures: parts.append("guessed from its pictures")
        case .slate: parts.append(footage.slates[row.clip.path].map { "slate: \($0.text.lowercased())" } ?? "filed by its slate")
        case nil: break
        }
        return parts.joined(separator: " · ")
    }

    /// The scene an unsorted clip seems to be about, ready to file it there:
    /// Stanley's when he named one he wasn't sure of, else the scene whose
    /// words it uses.
    private func suggestion(for clip: ClipMatch, in outline: StoryboardOutline) -> FootageSuggestion? {
        if let brief = footage.brief(of: clip.path), let sceneID = brief.sceneID,
           let scene = outline.scenes.first(where: { $0.id == sceneID }) {
            let why = brief.reason.isEmpty ? "Stanley isn't sure." : "Stanley isn't sure: \(brief.reason)"
            return FootageSuggestion(title: numberedTitle(of: scene, in: outline), sceneID: scene.id, words: [],
                                     help: why)
        }
        if let found = footage.suggestions[clip.path],
           let scene = outline.scenes.first(where: { $0.id == found.sceneID }) {
            return FootageSuggestion(title: numberedTitle(of: scene, in: outline), sceneID: scene.id, words: found.words,
                                     help: "You say \(found.words.joined(separator: ", ")) in this clip, which are in that scene's titles and notes.")
        }
        // Nothing is said in it: go by when it was filmed
        guard let timed = footage.timeSuggestions[clip.path],
              let scene = outline.scenes.first(where: { $0.id == timed.sceneID }) else { return nil }
        let shot = scene.shots.first { $0.id == timed.shotID }
        let code = shot.flatMap { shotCodes(of: outline)[$0.id] }
        let title = shot.map { "\(code ?? "") \($0.listTitle)".trimmingCharacters(in: .whitespaces) }
            ?? numberedTitle(of: scene, in: outline)
        let why: String
        switch timed.reason {
        case .tickedAfter(let seconds):
            let minutes = Int((seconds / 60).rounded())
            why = "Nothing is said in this clip. You marked that shot as filmed \(minutes < 1 ? "just" : "\(countOf(minutes, "minute"))") after it was recorded."
        case .betweenTakes:
            why = "Nothing is said in this clip. It was recorded between takes of that scene."
        }
        return FootageSuggestion(title: title, sceneID: scene.id, words: [], help: why, shotID: shot?.id)
    }

    /// What to do when the clips did not sort themselves, in plain words.
    private func adviceText(_ advice: FootageAdvice) -> String? {
        switch advice {
        case .none:
            return nil
        case .noSpeech:
            return "Nothing is said in these clips, so there are no lines to match. File each one under a scene with its File button, and it will fill that shot in the rough cut."
        case .thinScript(let scriptWords, let heardWords):
            return "Your script has \(countOf(scriptWords, "spoken word")) and these clips have \(heardWords.formatted()). Clips sort themselves when you say the script's lines, so for a video filmed without a script, file each clip under a scene with its File button. Where a clip talks about a scene's notes, a suggestion is shown: click it to file the clip there."
        case .noMatch:
            return "None of the script's lines were heard in these clips. If this is the right project, file each clip under a scene with its File button, or click a suggestion where one is shown."
        }
    }

    private func unsortedDetail(_ clip: ClipMatch) -> String {
        guard let recordedAt = clip.recordedAt else { return "Nothing from the script" }
        let filmed = Date(timeIntervalSince1970: recordedAt).formatted(date: .abbreviated, time: .shortened)
        return "Filmed \(filmed)"
    }

    private func clipRow(_ clip: ClipMatch, detail: String, byHand: Bool, shot: Shot?,
                         in outline: StoryboardOutline, suggestion: FootageSuggestion? = nil) -> some View {
        var show: (() -> Void)?
        if let shot {
            show = {
                model.chooseTakesShot(shot.id)
                model.tab = .takes
            }
        }
        var angle: String?
        var angleHelp = ""
        if let group = footage.group(of: clip.path), let member = group.member(clip.path) {
            angle = "\(member.role.defaultName), \(countOf(group.members.count, "angle"))"
            var others: [String] = []
            for other in group.members where other.path != clip.path {
                others.append("\(other.clipName) (\(other.role.defaultName))")
            }
            angleHelp = "Recorded the same moment as \(others.joined(separator: ", ")). "
                + (group.isLead(clip.path) ? "Its marks are used for every angle."
                                           : "Its marks come from the \(group.leadRole?.defaultName ?? "main") camera.")
        }
        let brief = footage.brief(of: clip.path)
        return FootageClipRow(clip: clip, detail: detail, byHand: byHand, outline: outline,
                              summary: brief?.summary, summaryHelp: brief?.reason ?? "",
                              angle: angle, angleHelp: angleHelp,
                              suggestion: suggestion,
                              marks: footage.plan?.marks(of: clip.path) ?? [],
                              onKeep: { footage.keep($0, in: clip.path) },
                              onFile: { footage.file(clip.path, under: $0) },
                              onRemove: { footage.remove(clip.path) },
                              onShow: show)
    }
}

private extension BeatFootage {
    var color: Color {
        switch self {
        case .kept: return .green
        case .unkept: return .orange
        case .none: return .secondary
        }
    }
}

/// A beat's name on its scene, coloured by the footage it has.
private struct BeatChip: View {
    let name: String
    let footage: BeatFootage

    var body: some View {
        Text(name)
            .font(.caption2)
            .lineLimit(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .foregroundStyle(footage == .none ? Color.secondary : Color.primary)
            .background(Capsule().fill(footage == .none ? Color.clear : footage.color.opacity(0.35)))
            .overlay(Capsule().strokeBorder(footage.color.opacity(0.8),
                                            style: StrokeStyle(lineWidth: 1, dash: footage == .none ? [3, 2] : [])))
            .accessibilityLabel("Story beat \(name)")
    }
}

/// The story's beats in order, each coloured by the footage it has, with a
/// line on what is still missing. Clicking a beat goes to its scene.
private struct StoryStrip: View {
    let beats: [BeatStatus]
    let onChoose: (BeatStatus) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("Story")
                    .font(.caption.weight(.semibold))
                Text(beatsSummary(beats))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    ForEach(beats) { beat in
                        Button {
                            onChoose(beat)
                        } label: {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(beat.name)
                                    .font(.caption)
                                    .lineLimit(1)
                                Text(detail(of: beat))
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .frame(minWidth: 96, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 6)
                                .fill(beat.footage == .none ? Color.clear : beat.footage.color.opacity(0.25)))
                            .overlay(RoundedRectangle(cornerRadius: 6)
                                .strokeBorder(beat.footage.color.opacity(0.8),
                                              style: StrokeStyle(lineWidth: 1, dash: beat.footage == .none ? [4, 3] : [])))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help("Go to this beat's scene")
                        .accessibilityLabel("\(beat.name), \(detail(of: beat))")
                    }
                }
            }
            if let line = missingBeatsLine(beats) {
                Text(line)
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func detail(of beat: BeatStatus) -> String {
        switch beat.footage {
        case .none:
            return "no footage"
        case .unkept:
            return "\(countOf(beat.clipCount, "clip")), none kept"
        case .kept:
            let clips = countOf(beat.clipCount, "clip")
            return beat.keeperSeconds > 0 ? "\(clips) · \(formatPosition(Int(beat.keeperSeconds.rounded())))" : clips
        }
    }
}

/// Something to drag into Final Cut. It looks like a button, so a click
/// says what to do with it instead of doing nothing.
private struct DragBadge: View {
    let title: String
    let systemImage: String
    let explanation: String
    let label: String
    let provider: () -> NSItemProvider
    @State private var isExplaining = false

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "line.3.horizontal")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Label(title, systemImage: systemImage)
                .font(.callout)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color.secondary.opacity(0.18)))
        .contentShape(Rectangle())
        .onDrag(provider)
        .onTapGesture { isExplaining = true }
        .popover(isPresented: $isExplaining, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 6) {
                Label("Drag, don't click", systemImage: "hand.draw")
                    .font(.callout.weight(.semibold))
                Text(explanation)
                    .font(.callout)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(12)
            .frame(width: 300, alignment: .leading)
        }
        .help(explanation)
        .accessibilityLabel(label)
        .accessibilityHint(explanation)
    }
}

/// A refined version of the dropped project (issue #707): what would come
/// out, by kind, each with its reason, and a badge to drag the new project.
private struct RefineBox: View {
    @ObservedObject var footage: FootageModel
    let refined: RefinedCut
    let provider: () -> NSItemProvider
    @State private var open: RefineKind?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Label("Refined cut", systemImage: "scissors")
                    .font(.callout.weight(.semibold))
                Spacer(minLength: 4)
                DragBadge(title: "Refined cut", systemImage: "film.stack",
                          explanation: "Drag this into your Final Cut library for a new project beside the one you dropped, with the changes left ticked taken out, connected clips moved with their words, and a chapter marker at each scene. Your own cut is not touched.",
                          label: "Drag the refined cut into Final Cut", provider: provider)
            }
            Text(refinedSummary(refined, targetSeconds: footage.refineTarget))
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(kinds, id: \.self) { kind in
                kindRow(kind)
            }
            let over = refinedSceneLengths(refined, outline: footage.outlineForRefine).filter {
                $0.planned > 0 && $0.seconds > Double($0.planned) * 1.25 + 2
            }
            if !over.isEmpty {
                Text("Still long against the plan: " + over.map {
                    "\($0.title) \(formatPosition(Int($0.seconds.rounded()))) of \(formatPosition($0.planned))"
                }.joined(separator: ", ") + ". Cutting what is said is yours to choose.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private var kinds: [RefineKind] {
        RefineKind.allCases.filter { kind in footage.refineChanges.contains { $0.kind == kind } }
    }

    private func kindRow(_ kind: RefineKind) -> some View {
        let changes = footage.refineChanges.filter { $0.kind == kind }
        let on = changes.filter { footage.usingRefine.contains($0.id) }
        let seconds = on.reduce(0) { $0 + $1.seconds }
        return DisclosureGroup(isExpanded: Binding(get: { open == kind }, set: { open = $0 ? kind : nil })) {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(changes) { change in
                    Toggle(isOn: Binding(
                        get: { footage.usingRefine.contains(change.id) },
                        set: { if $0 { footage.usingRefine.insert(change.id) } else { footage.usingRefine.remove(change.id) } })) {
                        Text("\(formatPosition(Int(change.at))) \(change.reason)")
                            .font(.caption)
                            .lineLimit(1)
                    }
                    .toggleStyle(.checkbox)
                }
            }
            .padding(.leading, 4)
        } label: {
            Toggle(isOn: Binding(get: { on.count == changes.count },
                                 set: { footage.useRefine(kind, $0) })) {
                Text("\(kind.label): \(on.count) of \(changes.count), \(String(format: "%.1f", seconds)) s")
                    .font(.caption)
            }
            .toggleStyle(.checkbox)
        }
    }
}

/// What each camera's angle is called in Final Cut (issue #612). The names
/// go on the clips with the marks, and on the multicam clip's angles.
private struct AngleNamesButton: View {
    @ObservedObject var footage: FootageModel
    @State private var isOpen = false

    var body: some View {
        Button {
            isOpen = true
        } label: {
            Image(systemName: "pencil")
        }
        .buttonStyle(.borderless)
        .help("Name the camera angles")
        .accessibilityLabel("Name the camera angles")
        .popover(isPresented: $isOpen, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Angle names")
                    .font(.callout.weight(.semibold))
                ForEach(footage.angleRoles, id: \.self) { role in
                    HStack {
                        Text(role.defaultName)
                            .font(.callout)
                            .frame(width: 70, alignment: .leading)
                        TextField(role.defaultName, text: Binding(
                            get: { footage.angleNames.name(of: role) },
                            set: { footage.rename(role, to: $0) }
                        ))
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("Name for the \(role.defaultName) angle")
                    }
                }
                Text("Final Cut shows these as each clip's camera angle.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(12)
            .frame(width: 260, alignment: .leading)
        }
    }
}

/// A scene suggested for an unsorted clip.
struct FootageSuggestion {
    let title: String
    let sceneID: Int
    let words: [String]
    /// Why this scene, shown on hover
    let help: String
    /// The shot to file it under, when the suggestion names one
    var shotID: Int? = nil
}

/// Asking Stanley, the person's AI coach, what the clips are about (epic
/// #674): the button, how far he has got, and what came of it.
private struct StanleyBar: View {
    @ObservedObject var footage: FootageModel
    let guessCount: Int
    let onAsk: () -> Void
    let onSend: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            Image(systemName: "sparkles")
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            if let progress = footage.briefing {
                ProgressView()
                    .controlSize(.small)
                Text("Stanley is reading your clips: \(progress.done) of \(progress.of)")
                    .font(.caption)
            } else if let progress = footage.takingPictures {
                ProgressView()
                    .controlSize(.small)
                Text("Taking a few pictures from silent clips on this Mac: \(progress.done) of \(progress.of)")
                    .font(.caption)
            } else if let ask = footage.pendingAsk {
                Text(ask.line)
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text(footage.briefMessage ?? explanation)
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 4)
            if footage.pendingAsk != nil {
                Button("Cancel") { footage.cancelPendingAsk() }
                    .controlSize(.small)
                Button("Send", action: onSend)
                    .controlSize(.small)
                    .keyboardShortcut(.defaultAction)
                    .help("Sends the clips' words and the small pictures from the silent ones to your own AI model.")
            } else if footage.briefing == nil && footage.takingPictures == nil {
                if guessCount > 0 {
                    Button("Accept the guesses") { footage.acceptStanleysGuesses() }
                        .controlSize(.small)
                        .help("Files the \(countOf(guessCount, "clip")) placed by Stanley or by their pictures where they were placed, as if you had filed them by hand.")
                }
                Button(footage.unbriefedCount > 0 ? "Ask Stanley" : "Ask again", action: onAsk)
                    .controlSize(.small)
                    .help("Sends what is said in each clip to your own AI model. Silent clips such as B-roll get a few small pictures taken on this Mac, and you see the cost before they are sent. Each clip gets a one-line summary and the scene it seems to be about.")
                    .accessibilityHint("Sends the clips' words, and pictures of silent clips once you agree, to your own AI model")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }

    private var explanation: String {
        let count = footage.unbriefedCount
        if count == 0 {
            return "Stanley has read every clip. Ask again after you change the script's scenes."
        }
        return "Stanley can sum up \(countOf(count, "clip")) and file each under the scene it's about. He reads the words, and looks at a few small pictures of silent clips once you've seen the cost. All on your own AI key."
    }
}

/// Opens the story draft (issue #680) and the check for gaps (issue #705).
private struct StoryBar: View {
    let onStory: () -> Void
    let onGaps: () -> Void
    let onTakes: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "text.book.closed")
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            Text("Stanley can draft the story from these clips, pick the best takes, or check the plan for anything still to film.")
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button("Best takes…", action: onTakes)
                .controlSize(.small)
                .help("For lines you said more than once: which take sounds best, and why.")
            Button("Find what's missing…", action: onGaps)
                .controlSize(.small)
                .help("Lists what the plan needs that no clip shows, and turns what you keep into pickup shots.")
            Button("Draft the story…", action: onStory)
                .controlSize(.small)
                .help("For footage filmed without a script: scenes, beats and the best part of each clip, in order.")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }
}

/// What the tab is for, shown until the first clip is added.
private struct FootageSteps: View {
    private let steps = [
        ("Add your clips", "Drag an event, or some of its clips, from the Final Cut browser onto the box above."),
        ("Check the sorting", "Each clip is filed under the scene whose lines you say in it. File the rest with a clip's File button."),
        ("See what to keep", "Green in a clip's bar is the best take of a line. Red is a false start or repeat, and dark gaps are silence."),
        ("Send it to Final Cut", "Drag Marks onto your event to rate and keyword the clips, or Rough cut for a new project in script order."),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Sort and trim your footage from the script")
                .font(.callout.weight(.semibold))
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(index + 1)")
                        .font(.caption.weight(.bold).monospacedDigit())
                        .frame(width: 18, height: 18)
                        .background(Circle().fill(Color.accentColor.opacity(0.25)))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(step.0)
                            .font(.callout)
                        Text(step.1)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Text("It works best once the script has the lines you say. For a video filmed without a script, you file clips by hand.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// Why the clips did not sort themselves, and what to do about it.
private struct FootageAdviceBanner: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "lightbulb")
                .foregroundStyle(.yellow)
                .accessibilityHidden(true)
            Text(text)
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Color.yellow.opacity(0.08))
    }
}

/// A Final Cut project dropped on the tab, checked against the story
/// (issue #614): its length, what the script has that it does not, and
/// what is still in it that the marks would have left out.
private struct TimelineCheckView: View {
    let check: TimelineCheck
    let codes: [Int: String]
    let message: String?
    let isReading: Bool
    let close: () -> Void
    @State private var showsScenes = false
    @State private var showsMissing = false
    @State private var showsRepeats = false
    @State private var showsLeftovers = true

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "checklist")
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                Text("Your cut: \(check.name ?? "the project you dropped")")
                    .font(.callout.weight(.semibold))
                    .lineLimit(1)
                Spacer(minLength: 4)
                Button(action: close) {
                    Image(systemName: "xmark")
                }
                .buttonStyle(.borderless)
                .help("Close the check")
                .accessibilityLabel("Close the check of your cut")
            }
            Text(lengthLine)
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            if isReading {
                Text("Still reading its clips. The check fills in as each one is read.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if let message {
                Text(message)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    if !check.leftovers.isEmpty {
                        DisclosureGroup("Still in the cut (\(check.leftovers.count))", isExpanded: $showsLeftovers) {
                            rows(check.leftovers.map(leftoverText))
                        }
                    }
                    if !check.missingLines.isEmpty {
                        DisclosureGroup("Lines not in the cut (\(check.missingLines.count))", isExpanded: $showsMissing) {
                            rows(check.missingLines.map { "\(codes[$0.shotID] ?? "") \($0.text)" })
                        }
                    }
                    if !check.repeatedLines.isEmpty {
                        DisclosureGroup("Lines in the cut twice (\(check.repeatedLines.count))", isExpanded: $showsRepeats) {
                            rows(check.repeatedLines.map { line in
                                "\(line.text) (at \(line.times.map { formatPosition(Int($0)) }.joined(separator: " and ")))"
                            })
                        }
                    }
                    DisclosureGroup("Length of each scene", isExpanded: $showsScenes) {
                        rows(check.scenes.map { scene in
                            "\(scene.title): \(formatPosition(Int(scene.seconds.rounded()))) of \(formatPosition(scene.planned)) planned"
                        })
                    }
                }
                .font(.caption)
            }
            .frame(maxHeight: 170)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Color.accentColor.opacity(0.06))
    }

    private func rows(_ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                Text(line)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.leading, 4)
    }

    /// "4:12 long against a 5:00 target. 18 of 20 clips traced to a scene."
    private var lengthLine: String {
        var text = "\(formatPosition(Int(check.seconds.rounded()))) long"
        if let target = check.targetSeconds, target > 0 {
            text += " against a \(formatPosition(target)) target"
        }
        text += ". \(check.tracedCount) of \(countOf(check.pieceCount, "clip")) traced to a scene"
        if check.unknownSeconds >= 1 {
            text += ", \(formatPosition(Int(check.unknownSeconds.rounded()))) not placed"
        }
        return text + "."
    }

    private func leftoverText(_ leftover: TimelineLeftover) -> String {
        let at = formatPosition(Int(leftover.at))
        switch leftover.kind {
        case .repeated: return "\(at) A line said again: \(leftover.line ?? "")"
        case .falseStart: return "\(at) A false start: \(leftover.line ?? "")"
        case .silence: return "\(at) Silence, \(Int(leftover.seconds.rounded())) seconds"
        case .slate: return "\(at) A spoken slate"
        }
    }
}

/// One figure in the Footage tab's summary.
private struct FootageStat: View {
    let value: String
    let label: String
    var tint: Color = .primary

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value)
                .font(.title3.weight(.semibold).monospacedDigit())
                .foregroundStyle(tint)
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A clip: its name, camera, what it covers and how long it is, with a
/// menu to file it under a scene or shot.
private struct FootageClipRow: View {
    let clip: ClipMatch
    let detail: String
    let byHand: Bool
    let outline: StoryboardOutline
    /// Stanley's one line about the clip (issue #677)
    let summary: String?
    let summaryHelp: String
    /// "Main, 3 angles" when other cameras recorded the same moment
    let angle: String?
    let angleHelp: String
    var suggestion: FootageSuggestion?
    let marks: [TrimMark]
    let onKeep: (TrimMark) -> Void
    let onFile: (ClipAssignment?) -> Void
    let onRemove: () -> Void
    /// Shows the clip's first shot in the Takes tab
    let onShow: (() -> Void)?

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(clip.clipName)
                        .font(.callout)
                        .lineLimit(1)
                    if let camera = clip.camera {
                        Text(camera)
                            .font(.caption2)
                            .lineLimit(1)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(Capsule().fill(Color.accentColor.opacity(0.2)))
                    }
                    if let angle {
                        Label(angle, systemImage: "video")
                            .font(.caption2)
                            .lineLimit(1)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(Capsule().fill(Color.purple.opacity(0.25)))
                            .help(angleHelp)
                    }
                }
                if let summary, !summary.isEmpty {
                    Text(summary)
                        .font(.caption)
                        .lineLimit(2)
                        .help(summaryHelp)
                }
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                if let suggestion {
                    Button {
                        onFile(ClipAssignment(sceneID: suggestion.sceneID, shotID: suggestion.shotID))
                    } label: {
                        Label("File under \(suggestion.title)", systemImage: "sparkles")
                            .font(.caption)
                            .lineLimit(1)
                    }
                    .buttonStyle(.link)
                    .help(suggestion.help)
                }
                if !marks.isEmpty {
                    TrimRibbon(marks: marks, duration: clip.duration)
                }
            }
            Spacer(minLength: 4)
            Text(lengths)
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            Menu {
                fileMenu
            } label: {
                Label("File", systemImage: "folder")
                    .font(.caption)
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .help("File under a scene or shot")
            .accessibilityLabel("File under a scene or shot")
        }
        .contentShape(Rectangle())
        .onTapGesture { onShow?() }
        .contextMenu { fileMenu }
        .help(onShow == nil ? "" : "Click to see this shot's takes")
        .accessibilityElement(children: .contain)
    }

    /// "0:22 / 1:31": keepers of the clip's length, or just its length.
    private var lengths: String {
        let whole = formatPosition(Int(clip.duration.rounded()))
        let kept = marks.filter { $0.kind == .keeper }.reduce(0) { $0 + $1.span.length }
        return kept > 0 ? "\(formatPosition(Int(kept.rounded()))) / \(whole)" : whole
    }

    @ViewBuilder
    private var fileMenu: some View {
        let repeats = marks.filter { $0.kind == .repeated }
        if !repeats.isEmpty {
            Menu("Keep another take") {
                ForEach(repeats) { mark in
                    Button("The take at \(formatPosition(Int(mark.span.start))): \(mark.line ?? "")") { onKeep(mark) }
                }
            }
            Divider()
        }
        ForEach(outline.scenes) { scene in
            Menu(numberedTitle(of: scene, in: outline)
                 + ((scene.beats ?? []).isEmpty ? "" : " (\((scene.beats ?? []).joined(separator: ", ")))")) {
                Button("The whole scene") { onFile(ClipAssignment(sceneID: scene.id)) }
                Divider()
                ForEach(scene.shots.filter(\.takesTime)) { shot in
                    Button(shot.title) { onFile(ClipAssignment(sceneID: scene.id, shotID: shot.id)) }
                }
            }
        }
        Divider()
        if byHand {
            Button("Let its words decide") { onFile(nil) }
        }
        Button("Remove from this project", action: onRemove)
    }
}

/// A shot whose lines are in no clip, with a way to put it down for a pickup.
private struct MissingShotRow: View {
    @ObservedObject var model: PanelModel
    let shot: Shot
    let storyboard: StoryboardSummary

    private var isPickup: Bool { model.takesStatus(of: shot) == "pickup" }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "exclamationmark.circle")
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
            Text("\(shot.title) has no clip yet")
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            Spacer(minLength: 4)
            if isPickup {
                Text("Needs pickup")
                    .font(.caption)
                    .foregroundStyle(.orange)
            } else {
                Button("Mark Needs pickup") {
                    model.markPickup(shot, in: storyboard)
                }
                .help("Put this shot on the list to film again")
            }
        }
    }
}

/// A clip from start to end: green to keep, red for false starts and
/// repeats, grey for silence, amber for talk that is not in the script.
private struct TrimRibbon: View {
    let marks: [TrimMark]
    let duration: Double

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                // Sound with no words in it: the bar itself. Silence is cut out of it.
                RoundedRectangle(cornerRadius: 3)
                    .fill(Color.unmarkedSound)
                ForEach(marks) { mark in
                    Rectangle()
                        .fill(mark.kind.color)
                        .frame(width: max(1, geometry.size.width * mark.span.length / max(duration, 0.1)))
                        .offset(x: geometry.size.width * mark.span.start / max(duration, 0.1))
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 3))
        }
        .frame(height: 8)
        .overlay(RoundedRectangle(cornerRadius: 3).stroke(Color.secondary.opacity(0.35), lineWidth: 0.5))
        .help("Green is the take to keep, red a false start, a repeat or a spoken slate, orange talk that is not in the script. Grey is sound with no words, and the dark gaps are silence.")
        .accessibilityElement()
        .accessibilityLabel(summary)
    }

    private var summary: String {
        func count(_ kind: TrimKind) -> Int { marks.filter { $0.kind == kind }.count }
        return "\(countOf(count(.keeper), "keeper")), \(countOf(count(.falseStart) + count(.repeated), "rejected take")), \(countOf(count(.silence), "silence"))"
    }
}

/// What the ribbon's colours mean.
private struct TrimLegend: View {
    var body: some View {
        HStack(spacing: 10) {
            ForEach([TrimKind.keeper, .repeated, .silence, .offScript], id: \.self) { kind in
                HStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(kind.color)
                        .frame(width: 9, height: 9)
                        .overlay(RoundedRectangle(cornerRadius: 2).stroke(Color.secondary.opacity(0.5), lineWidth: 0.5))
                        .accessibilityHidden(true)
                    Text(kind.legend)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            HStack(spacing: 4) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color.unmarkedSound)
                    .frame(width: 9, height: 9)
                    .accessibilityHidden(true)
                Text("Sound, no words")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
    }
}

private extension Color {
    /// A clip's sound where nothing was heard as words
    static let unmarkedSound = Color.secondary.opacity(0.45)
}

private extension TrimKind {
    var color: Color {
        switch self {
        case .keeper: return .green
        case .falseStart, .repeated: return .red.opacity(0.75)
        case .silence: return .black.opacity(0.7)
        case .slate: return .red.opacity(0.75)
        case .offScript: return .orange
        }
    }

    var legend: String {
        switch self {
        case .keeper: return "Keeper"
        case .falseStart, .repeated: return "False start or repeat"
        case .silence: return "Silence"
        case .slate: return "Slate"
        case .offScript: return "Off script"
        }
    }
}
