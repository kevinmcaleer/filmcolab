import AppKit
import SwiftUI
import FilmColabKit

/// One project's scenes and shots, in storyboard order.
struct OutlineView: View {
    @ObservedObject var model: PanelModel
    let storyboard: StoryboardSummary
    @Environment(\.openURL) private var openURL

    private var subtitle: String? {
        guard let outline = model.outline else { return nil }
        let shots = outline.scenes.reduce(0) { $0 + $1.shots.count }
        return "\(countOf(outline.scenes.count, "scene")), \(countOf(shots, "shot")), \(formatLength(outline.totalSeconds))"
    }

    var body: some View {
        PanelHeader(title: storyboard.title, subtitle: subtitle, back: model.showStoryboards) {
            RefreshButton(model: model)
            if let url = model.webURL(of: storyboard) {
                Button { openURL(url) } label: {
                    Image(systemName: "safari")
                }
                .buttonStyle(.borderless)
                .help("Open in FilmColab")
                .accessibilityLabel("Open in FilmColab")
            }
        }
        Divider()

        if let outline = model.outline {
            if outline.scenes.isEmpty {
                EmptyMessage(title: "No scenes yet",
                             detail: "Add scenes and shots on the storyboard, then refresh.")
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
        return List {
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
                                thumbnail: model.thumbnails[shot.id])
                    }
                } header: {
                    HStack {
                        Text(scene.title)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                        Spacer()
                        Text("\(countOf(scene.shots.count, "shot")), \(formatLength(scene.seconds))")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .listStyle(.inset)
    }
}

/// A shot: its frame, where it sits on the timeline, the camera note and the script.
struct ShotRow: View {
    let shot: Shot
    let start: Int
    let thumbnail: NSImage?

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
                        .lineLimit(3)
                        .help(script)
                }
            }
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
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
        .accessibilityHidden(true)
    }
}
