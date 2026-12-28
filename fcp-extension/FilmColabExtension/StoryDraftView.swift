import SwiftUI
import FilmColabKit

/// Drafting a story from the footage (issue #680): choose a shape, see the
/// cost, then look the draft over, rename scenes and take out what you don't
/// want before it is written into the script.
struct StoryDraftSheet: View {
    @ObservedObject var footage: FootageModel
    let onCost: () -> Void
    let onDraft: () -> Void
    let onWrite: (StoryPlacement) -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Draft the story from your clips", systemImage: "text.book.closed")
                    .font(.headline)
                Spacer()
                Button("Close", action: onClose)
                    .keyboardShortcut(.cancelAction)
            }
            step
        }
        .padding(16)
        .frame(minWidth: 520, idealWidth: 600, minHeight: 440, idealHeight: 620)
    }

    @ViewBuilder
    private var step: some View {
        switch footage.storyStep {
        case .idle:
            start(nil)
        case .failed(let message):
            start(message)
        case .costing:
            waiting("Working out what it would cost")
        case .confirm(let line):
            VStack(alignment: .leading, spacing: 12) {
                Text(line)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button("Back") { footage.resetStory() }
                    Spacer()
                    Button("Draft it", action: onDraft)
                        .keyboardShortcut(.defaultAction)
                }
                Spacer()
            }
        case .drafting:
            waiting("Stanley is reading your clips and drafting the story. This can take a minute.")
        case .review:
            review
        case .writing:
            waiting("Writing the story into the script")
        case .written(let message):
            VStack(alignment: .leading, spacing: 12) {
                Text(message)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Spacer()
                    Button("Done") {
                        footage.resetStory()
                        onClose()
                    }
                    .keyboardShortcut(.defaultAction)
                }
                Spacer()
            }
        }
    }

    private func start(_ problem: String?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Stanley reads what is said and seen in each clip, in the order you filmed them, and suggests scenes that follow a story shape, each with the parts of clips that tell it. You look it over before anything is written.")
                .fixedSize(horizontal: false, vertical: true)
            Picker("Story shape", selection: $footage.storyShapeID) {
                Text("Let Stanley choose").tag(String?.none)
                ForEach(footage.storyShapes) { shape in
                    Text(shape.name).tag(String?.some(shape.id))
                }
            }
            if let id = footage.storyShapeID, let shape = footage.storyShapes.first(where: { $0.id == id }) {
                Text("Beats: " + shape.beats.joined(separator: ", "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Next", action: onCost)
                    .keyboardShortcut(.defaultAction)
            }
            Spacer()
        }
    }

    private func waiting(_ text: String) -> some View {
        VStack(spacing: 10) {
            Spacer()
            ProgressView()
            Text(text)
                .font(.callout)
                .multilineTextAlignment(.center)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var review: some View {
        if let draft = footage.storyDraft {
            VStack(alignment: .leading, spacing: 8) {
                Text(draftSummary(draft, clipCount: footage.library.paths.count)
                     + (shapeName(draft.shape).map { ", shaped as \($0)" } ?? "")
                     + ". Rename a scene, or take out anything you don't want.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                List {
                    ForEach(Array(draft.scenes.indices), id: \.self) { index in
                        sceneSection(draft.scenes[index], at: index)
                    }
                }
                .listStyle(.inset)
                HStack {
                    Button("Start again") { footage.resetStory() }
                    Spacer()
                    Button("Replace the script") { onWrite(.replace) }
                        .help("The script becomes this story. The old one is kept in the script's versions.")
                    Button("Add after the script") { onWrite(.append) }
                        .keyboardShortcut(.defaultAction)
                        .help("Adds these scenes after what the script already says.")
                }
            }
        }
    }

    private func shapeName(_ id: String?) -> String? {
        guard let id else { return nil }
        return footage.storyShapes.first { $0.id == id }?.name.lowercased()
    }

    private func titleBinding(_ index: Int) -> Binding<String> {
        Binding(
            get: { footage.storyDraft?.scenes.indices.contains(index) == true ? footage.storyDraft!.scenes[index].title : "" },
            set: { value in
                guard var draft = footage.storyDraft, draft.scenes.indices.contains(index) else { return }
                var scenes = draft.scenes
                scenes[index].title = value
                draft = StoryDraft(shape: draft.shape, scenes: scenes, unused: draft.unused,
                                   modelLabel: draft.modelLabel, costMicrodollars: draft.costMicrodollars)
                footage.storyDraft = draft
            })
    }

    private func sceneSection(_ scene: DraftScene, at index: Int) -> some View {
        Section {
            ForEach(scene.selects) { select in
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: select.isBRoll ? "film" : "person.wave.2")
                        .foregroundStyle(.secondary)
                        .frame(width: 16)
                        .accessibilityLabel(select.isBRoll ? "B-roll" : "Talking")
                    VStack(alignment: .leading, spacing: 2) {
                        Text(select.title)
                            .font(.callout)
                        Text("\(select.name), \(storyClock(select.start)) to \(storyClock(select.end))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text(select.isBRoll ? select.why : "“\(select.words)”")
                            .font(.caption)
                            .lineLimit(2)
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 4)
                    Button {
                        footage.removeSelect(select.id, fromScene: index)
                    } label: {
                        Image(systemName: "minus.circle")
                    }
                    .buttonStyle(.borderless)
                    .help("Take this out of the story")
                    .accessibilityLabel("Take \(select.title) out of the story")
                }
                .padding(.vertical, 2)
            }
        } header: {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if !scene.beat.isEmpty {
                        Text(scene.beat)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(Capsule().fill(Color.accentColor.opacity(0.15)))
                    }
                    TextField("Scene title", text: titleBinding(index))
                        .textFieldStyle(.plain)
                        .font(.callout.weight(.semibold))
                    Text(storyClock(scene.seconds))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button {
                        footage.removeScene(at: index)
                    } label: {
                        Image(systemName: "trash")
                    }
                    .buttonStyle(.borderless)
                    .help("Take this scene out of the story")
                    .accessibilityLabel("Take the scene \(scene.title) out of the story")
                }
                if !scene.purpose.isEmpty {
                    Text(scene.purpose)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .textCase(nil)
        }
    }
}
