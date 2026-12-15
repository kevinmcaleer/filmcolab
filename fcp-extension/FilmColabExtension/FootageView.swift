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
    }

    // MARK: Dropping an event in

    private var dropZone: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: "film.stack")
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text("Drag an event or its clips here from the Final Cut browser. Clips are read on this Mac.")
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
                    let urls = mediaURLs(inFCPXML: data)
                    Task { @MainActor in footage.add(urls, reading: takes) }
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
                EmptyMessage(title: takes.working == nil ? "No footage yet" : "Reading your clips",
                             detail: "Each clip is filed under the scene whose lines are said in it.")
            } else {
                summary(sort)
                Divider()
                List {
                    ForEach(Array(sort.scenes.enumerated()), id: \.element.id) { index, item in
                        if item.hasLines || !item.clips.isEmpty {
                            sceneSection(item, at: index, in: outline)
                        }
                    }
                    if !sort.unsorted.isEmpty {
                        Section {
                            ForEach(sort.unsorted) { clip in
                                clipRow(clip, detail: unsortedDetail(clip), byHand: false, shot: nil, in: outline)
                            }
                        } header: {
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Unsorted")
                                    .font(.callout.weight(.semibold))
                                Text("\(countOf(sort.unsorted.count, "clip")) with nothing from the script. File them with the folder button.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .textCase(nil)
                        }
                    }
                }
                .listStyle(.inset)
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
            FootageStat(value: "\(sort.missingCount)",
                        label: sort.missingCount == 1 ? "shot not found" : "shots not found",
                        tint: sort.missingCount == 0 ? .green : .orange)
            if !sort.unsorted.isEmpty {
                FootageStat(value: "\(sort.unsorted.count)", label: "unsorted")
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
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
                    clipRow(row.clip, detail: detail(of: row), byHand: row.byHand, shot: row.shots.first, in: outline)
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
                        Text(numberedTitle(of: item.scene, in: outline))
                            .font(.callout.weight(.semibold))
                            .foregroundStyle(.primary)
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
        }
    }

    private func status(of item: SceneFootage) -> String {
        var parts = [countOf(item.clips.count, "clip")]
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

    private func detail(of row: SceneClip) -> String {
        var parts: [String] = []
        if !row.shots.isEmpty { parts.append(row.shots.map(\.title).joined(separator: ", ")) }
        if row.takeCount > 0 { parts.append(countOf(row.takeCount, "take")) }
        if row.byHand { parts.append("filed by hand") }
        return parts.joined(separator: " · ")
    }

    private func unsortedDetail(_ clip: ClipMatch) -> String {
        guard let recordedAt = clip.recordedAt else { return "Nothing from the script" }
        let filmed = Date(timeIntervalSince1970: recordedAt).formatted(date: .abbreviated, time: .shortened)
        return "Filmed \(filmed)"
    }

    private func clipRow(_ clip: ClipMatch, detail: String, byHand: Bool, shot: Shot?,
                         in outline: StoryboardOutline) -> some View {
        var show: (() -> Void)?
        if let shot {
            show = {
                model.chooseTakesShot(shot.id)
                model.tab = .takes
            }
        }
        return FootageClipRow(clip: clip, detail: detail, byHand: byHand, outline: outline,
                              onFile: { footage.file(clip.path, under: $0) },
                              onRemove: { footage.remove(clip.path) },
                              onShow: show)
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
                }
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 4)
            Text(formatPosition(Int(clip.duration.rounded())))
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            Menu {
                fileMenu
            } label: {
                Image(systemName: "folder")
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

    @ViewBuilder
    private var fileMenu: some View {
        ForEach(outline.scenes) { scene in
            Menu(numberedTitle(of: scene, in: outline)) {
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
