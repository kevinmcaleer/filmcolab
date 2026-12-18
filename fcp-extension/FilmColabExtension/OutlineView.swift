import AppKit
import SwiftUI
import FilmColabKit

/// One project's scenes and shots, in storyboard order. Drag a scene or shot
/// onto the Final Cut timeline; when the open Final Cut project is this
/// project's export, the shot under the playhead is highlighted and clicking
/// a shot moves the playhead to it.
struct OutlineView: View {
    @ObservedObject var model: PanelModel
    let storyboard: StoryboardSummary
    @Environment(\.openURL) private var openURL
    /// The Shots tab as the plain shot list (code, type, title, cast, length)
    /// or as frames with their script
    @AppStorage("shotsAsList") private var shotsAsList = true

    private var subtitle: String? {
        guard let outline = model.outline else { return nil }
        let shots = outline.scenes.reduce(0) { $0 + $1.shots.count }
        return "\(countOf(outline.scenes.count, "scene")), \(countOf(shots, "shot")), \(formatLength(outline.totalSeconds))"
    }

    var body: some View {
        PanelHeader(title: storyboard.title, subtitle: subtitle, back: model.showStoryboards) {
            RefreshButton(model: model)
            Image(systemName: "film.stack")
                .foregroundStyle(.secondary)
                .padding(.horizontal, 2)
                .onDrag { model.dragProvider(forProject: storyboard) }
                .help("Drag onto a library in Final Cut to add the whole project")
                .accessibilityLabel("Drag the whole project into Final Cut")
            Image(systemName: "bookmark")
                .foregroundStyle(.secondary)
                .padding(.horizontal, 2)
                .onDrag { model.dragProvider(forScriptMarkers: storyboard) }
                .help("Drag to the start of your edit: a chapter marker for each scene and a to-do for each B-roll and on-screen cue")
                .accessibilityLabel("Drag the script's markers into Final Cut")
            Image(systemName: "captions.bubble")
                .foregroundStyle(.secondary)
                .padding(.horizontal, 2)
                .onDrag { model.dragProvider(forCaptions: storyboard) }
                .help("Drag to the start of your edit: the script's spoken lines as captions, timed to each shot")
                .accessibilityLabel("Drag the script's captions into Final Cut")
            if let url = model.webURL(of: storyboard) {
                Button { openURL(url) } label: {
                    Image(systemName: "safari")
                }
                .buttonStyle(.borderless)
                .help("Open in FilmColab")
                .accessibilityLabel("Open in FilmColab")
            }
        }
        Picker("View", selection: $model.tab) {
            ForEach(ProjectTab.allCases) { tab in
                Text(tab.title).tag(tab)
            }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .padding(.horizontal, 12)
        .padding(.bottom, 8)

        switch model.tab {
        case .shots:
            FollowBar(model: model)
            HStack {
                Spacer()
                Picker("Show shots as", selection: $shotsAsList) {
                    Image(systemName: "list.bullet").tag(true)
                        .help("Shot list")
                        .accessibilityLabel("Shot list")
                    Image(systemName: "photo.on.rectangle").tag(false)
                        .help("Frames and script")
                        .accessibilityLabel("Frames and script")
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
            Divider()
            shots
        case .script:
            FollowBar(model: model, followsRealCut: true)
            Divider()
            ZStack(alignment: .bottom) {
                HostedPageView(page: model.scriptPage)
                if let drop = model.hostDrop {
                    HostDropTile(model: model, drop: drop)
                }
            }
        case .teleprompter:
            TeleprompterTab(model: model, storyboard: storyboard)
        case .takes:
            FollowBar(model: model, followsRealCut: true)
            Divider()
            TakesTab(model: model, takes: model.takes, storyboard: storyboard)
        case .footage:
            FootageTab(model: model, takes: model.takes, footage: model.footage, storyboard: storyboard)
        }
    }

    @ViewBuilder
    private var shots: some View {
        if let outline = model.outline {
            if outline.scenes.isEmpty {
                EmptyMessage(title: "No scenes yet",
                             detail: "Add scenes and shots on the storyboard, then refresh.")
            } else if shotsAsList {
                SimpleShotList(model: model, storyboard: storyboard, outline: outline)
            } else {
                shotList(outline)
            }
        } else if model.isLoading {
            EmptyMessage(title: "Loading…", detail: nil)
        } else {
            EmptyMessage(title: "Couldn't load this project", detail: "Refresh to try again.")
        }
    }

    private func shotList(_ outline: StoryboardOutline) -> some View {
        let starts = outline.shotStarts
        let current = model.currentCardID
        return ScrollViewReader { reader in
            List {
                ForEach(outline.scenes) { scene in
                    Section {
                        if scene.shots.isEmpty {
                            Text("No shots in this scene")
                                .font(.callout)
                                .foregroundStyle(.secondary)
                        }
                        ForEach(scene.shots) { shot in
                            ShotRow(shot: shot,
                                    start: starts[shot.id] ?? 0,
                                    thumbnail: model.thumbnails[shot.id],
                                    isCurrent: shot.id == current)
                                .id(shot.id)
                                .contentShape(Rectangle())
                                .onTapGesture { model.jump(to: shot.id) }
                                .onDrag { model.dragProvider(forCard: shot.id, named: shot.title, in: storyboard) }
                                .help(model.isFollowing ? "Click to move the playhead here. Drag onto the timeline to add this shot."
                                                        : "Drag onto the timeline to add this shot.")
                                .listRowBackground(shot.id == current ? Color.accentColor.opacity(0.18) : Color.clear)
                        }
                    } header: {
                        SceneHeader(scene: scene, isCurrent: scene.id == current)
                            .id(scene.id)
                            .contentShape(Rectangle())
                            .onTapGesture { model.jump(to: scene.id) }
                            .onDrag { model.dragProvider(forCard: scene.id, named: scene.title, in: storyboard) }
                            .help("Drag onto the timeline to add this scene's shots as one clip.")
                    }
                }
            }
            .listStyle(.inset)
            .onChange(of: current) { id in
                guard let id else { return }
                withAnimation(.easeInOut(duration: 0.2)) { reader.scrollTo(id, anchor: .center) }
            }
        }
    }
}

/// Says whether the panel is following Final Cut's playhead, and why not.
struct FollowBar: View {
    @ObservedObject var model: PanelModel
    /// The Script tab follows any open Final Cut project; the Shots list only the export
    var followsRealCut = false

    private var text: String? {
        guard model.canSeeTimeline, model.timelineMap != nil else { return nil }
        if model.isFollowing {
            return "Following the playhead. Click a shot to move it there."
        }
        if followsRealCut, model.isFollowingRealCut, let name = model.timelineState.sequenceName {
            return "Following \u{201C}\(name)\u{201D}. Tap Starts here as each shot begins to line the script up with your cut."
        }
        guard model.timelineState.sequenceName != nil else {
            return "Open this project's Final Cut export to follow the playhead."
        }
        return "The open Final Cut project isn't this project's export, so the panel can't follow the playhead."
    }

    private var following: Bool {
        model.isFollowing || (followsRealCut && model.isFollowingRealCut)
    }

    var body: some View {
        if let text {
            HStack(spacing: 6) {
                Image(systemName: following ? "dot.radiowaves.left.and.right" : "info.circle")
                    .foregroundStyle(following ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                Text(text)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
        }
    }
}

struct SceneHeader: View {
    let scene: StoryboardScene
    let isCurrent: Bool

    var body: some View {
        HStack {
            Text(scene.title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isCurrent ? Color.accentColor : Color.primary)
                .lineLimit(1)
            Spacer()
            Text("\(countOf(scene.shots.count, "shot")), \(formatLength(scene.seconds))")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
        }
    }
}

/// A shot: its frame, where it sits on the timeline, the camera note and the script.
struct ShotRow: View {
    let shot: Shot
    let start: Int
    let thumbnail: NSImage?
    var isCurrent = false

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            frame
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(shot.title)
                        .font(.callout.weight(.medium))
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text("\(formatPosition(start)) · \(formatLength(shot.seconds))")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                if let camera = shot.cameraDirection, !camera.isEmpty {
                    Label(camera, systemImage: "video")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                if let script = shot.script {
                    Text(script)
                        .font(.caption)
                        .lineLimit(isCurrent ? nil : 3)
                        .fixedSize(horizontal: false, vertical: isCurrent)
                }
            }
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }

    private var frame: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 4)
                .fill(Color.secondary.opacity(0.15))
            if let thumbnail {
                Image(nsImage: thumbnail)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 4))
            } else {
                Image(systemName: "photo")
                    .foregroundStyle(.tertiary)
            }
        }
        .frame(width: 96, height: 54)
        .overlay(
            RoundedRectangle(cornerRadius: 4)
                .stroke(isCurrent ? Color.accentColor : Color.clear, lineWidth: 2)
        )
        .accessibilityHidden(true)
    }
}

/// The plain shot list, as on the storyboard's Lists panel: each shot's code
/// (scene.shot), type, title, who speaks in it and how long it runs. Wide
/// panels get columns; narrow ones put type and cast under the title.
struct SimpleShotList: View {
    @ObservedObject var model: PanelModel
    let storyboard: StoryboardSummary
    let outline: StoryboardOutline

    var body: some View {
        let codes = outline.shotCodes
        let current = model.currentCardID
        GeometryReader { geometry in
            let wide = geometry.size.width >= 480
            VStack(spacing: 0) {
                if wide {
                    ShotListColumns(code: Text("Shot"), title: Text("Title"), type: Text("Type"),
                                    cast: Text("Cast"), length: Text("Length"))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 20)
                        .padding(.vertical, 4)
                    Divider()
                }
                ScrollViewReader { reader in
                    List {
                        ForEach(outline.scenes) { scene in
                            Section {
                                ForEach(scene.shots) { shot in
                                    SimpleShotRow(shot: shot, code: codes[shot.id] ?? "", wide: wide,
                                                  isCurrent: shot.id == current)
                                        .id(shot.id)
                                        .contentShape(Rectangle())
                                        .onTapGesture { model.jump(to: shot.id) }
                                        .onDrag { model.dragProvider(forCard: shot.id, named: shot.title, in: storyboard) }
                                        .help(model.isFollowing ? "Click to move the playhead here. Drag onto the timeline to add this shot."
                                                                : "Drag onto the timeline to add this shot.")
                                        .listRowBackground(shot.id == current ? Color.accentColor.opacity(0.18) : Color.clear)
                                }
                            } header: {
                                SceneHeader(scene: scene, isCurrent: scene.id == current)
                                    .id(scene.id)
                                    .contentShape(Rectangle())
                                    .onTapGesture { model.jump(to: scene.id) }
                                    .onDrag { model.dragProvider(forCard: scene.id, named: scene.title, in: storyboard) }
                                    .help("Drag onto the timeline to add this scene's shots as one clip.")
                            }
                        }
                    }
                    .listStyle(.inset)
                    .onChange(of: current) { id in
                        guard let id else { return }
                        withAnimation(.easeInOut(duration: 0.2)) { reader.scrollTo(id, anchor: .center) }
                    }
                }
            }
        }
    }
}

/// The shot list's columns, shared by the header and the rows so they line up.
struct ShotListColumns<Code: View, Title: View, Kind: View, Cast: View, Length: View>: View {
    let code: Code
    let title: Title
    let type: Kind
    let cast: Cast
    let length: Length

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            code.frame(width: 36, alignment: .leading)
            title.frame(maxWidth: .infinity, alignment: .leading)
            type.frame(width: 112, alignment: .leading)
            cast.frame(width: 96, alignment: .leading)
            length.frame(width: 48, alignment: .trailing)
        }
        .lineLimit(1)
    }
}

/// One row of the plain shot list.
struct SimpleShotRow: View {
    let shot: Shot
    let code: String
    let wide: Bool
    var isCurrent = false

    private var length: String { shot.takesTime ? formatLength(shot.seconds) : "\u{2013}" }
    private var cast: String { shot.cast ?? "\u{2013}" }

    var body: some View {
        Group {
            if wide {
                ShotListColumns(
                    code: Text(code).font(.callout.monospacedDigit()).foregroundStyle(.secondary),
                    title: Text(shot.listTitle).font(.callout.weight(isCurrent ? .semibold : .regular)),
                    type: Text(shot.typeLabel).font(.callout).foregroundStyle(.secondary),
                    cast: Text(cast).font(.callout).foregroundStyle(.secondary),
                    length: Text(length).font(.callout.monospacedDigit()).foregroundStyle(.secondary))
                    .help(shot.cast.map { "\(shot.listTitle). Cast: \($0)" } ?? shot.listTitle)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(code)
                        .font(.callout.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .frame(width: 36, alignment: .leading)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(shot.listTitle)
                            .font(.callout.weight(isCurrent ? .semibold : .regular))
                            .lineLimit(1)
                        Text([shot.typeLabel, shot.cast].compactMap { $0 }.joined(separator: " \u{00B7} "))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Text(length)
                        .font(.callout.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }
}
