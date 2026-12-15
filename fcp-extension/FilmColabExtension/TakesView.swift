import AppKit
import SwiftUI
import UniformTypeIdentifiers
import FilmColabKit

/// The Takes tab (issue #391): drop recorded clips in, and each line of the
/// shot at the playhead lists where it was said, best take first, ready to
/// drag onto the timeline. Lines nobody said yet can be marked for a pickup.
struct TakesTab: View {
    @ObservedObject var model: PanelModel
    @ObservedObject var takes: TakesModel
    let storyboard: StoryboardSummary
    @State private var isTargeted = false

    private var shot: Shot? { model.takesShot }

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
                if takes.needsAccessTo != nil {
                    Button("Choose clips…", action: chooseClips)
                }
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
        Divider()
        shotPicker
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        Divider()
        if let shot {
            lines(of: shot)
        } else {
            EmptyMessage(title: "No shot at the playhead",
                         detail: "Move the playhead over a shot, or pick one above.")
        }
    }

    // MARK: Dropping clips in

    private var dropZone: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: "waveform")
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text(dropText)
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Button("Choose…", action: chooseClips)
                    .help("Choose recorded clips to transcribe")
            }
            if let working = takes.working {
                ProgressView(value: Double(takes.batchDone), total: Double(max(takes.batchTotal, 1))) {
                    Text("Transcribing \(working) (\(takes.batchDone + 1) of \(takes.batchTotal))")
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
        .accessibilityLabel("Drop recorded clips here")
    }

    private var dropText: String {
        let count = takes.transcripts.count
        let lead = count == 0 ? "No clips transcribed yet." : "\(countOf(count, "clip")) transcribed."
        return "\(lead) Drag clips here from the Final Cut browser. Words are recognised on this Mac."
    }

    /// Clips from Final Cut's browser come as FCPXML naming their media;
    /// files from Finder come as file URLs.
    private func accept(_ providers: [NSItemProvider]) -> Bool {
        var accepted = false
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                accepted = true
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url else { return }
                    Task { @MainActor in takes.add([url]) }
                }
            } else if let type = fcpxmlPasteboardTypes.first(where: provider.hasItemConformingToTypeIdentifier) {
                accepted = true
                provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                    guard let data else { return }
                    let event = droppedEvent(inFCPXML: data)
                    Task { @MainActor in takes.add(event.urls, sourceStarts: event.sourceStarts) }
                }
            }
        }
        return accepted
    }

    /// The panel can only open files it was given: choosing them here gives it access.
    private func chooseClips() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.movie, .audio]
        panel.message = "Choose the clips to transcribe"
        panel.prompt = "Transcribe"
        if let folder = takes.needsAccessTo { panel.directoryURL = folder }
        guard panel.runModal() == .OK else { return }
        takes.accessGranted()
        takes.add(panel.urls)
    }

    // MARK: The shot's lines

    private var shotPicker: some View {
        HStack(spacing: 6) {
            Picker("Shot", selection: Binding(get: { model.takesShot?.id ?? -1 },
                                              set: { model.chooseTakesShot($0 == -1 ? nil : $0) })) {
                if model.takesShotID == nil {
                    Text(shot.map { "At the playhead: \($0.title)" } ?? "At the playhead").tag(shot?.id ?? -1)
                }
                ForEach(model.outline?.scenes ?? []) { scene in
                    Section(scene.title) {
                        ForEach(scene.shots.filter { !spokenLines($0.markdownContent).isEmpty }) { shot in
                            Text(shot.title).tag(shot.id)
                        }
                    }
                }
            }
            .labelsHidden()
            if model.takesShotID != nil {
                Button {
                    model.chooseTakesShot(nil)
                } label: {
                    Image(systemName: "dot.radiowaves.left.and.right")
                }
                .buttonStyle(.borderless)
                .help("Follow the playhead again")
                .accessibilityLabel("Follow the playhead again")
            }
        }
    }

    @ViewBuilder
    private func lines(of shot: Shot) -> some View {
        let spoken = spokenLines(shot.markdownContent)
        if spoken.isEmpty {
            EmptyMessage(title: "Nothing is said in this shot", detail: "Takes are found by the words said in them.")
        } else {
            let matcher = TakeMatcher()
            List {
                ForEach(Array(spoken.enumerated()), id: \.offset) { _, line in
                    let found = matcher.takes(of: line, in: takes.transcripts)
                    Section {
                        if found.isEmpty {
                            MissingLineRow(model: model, shot: shot, storyboard: storyboard,
                                           hasClips: !takes.transcripts.isEmpty)
                        }
                        ForEach(Array(found.enumerated()), id: \.offset) { index, take in
                            TakeRow(take: take, number: index + 1, of: found.count)
                                .onDrag { model.dragProvider(forTake: take, in: takes.transcripts) }
                                .help("Drag onto the Final Cut timeline")
                        }
                    } header: {
                        Text(line)
                            .font(.callout)
                            .textCase(nil)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .listStyle(.inset)
        }
    }
}

/// One take of a line: which clip, when in it, and how closely it matches.
struct TakeRow: View {
    let take: TakeMatch
    let number: Int
    let of: Int

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "line.3.horizontal")
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(take.clipName)
                    .font(.callout.weight(number == 1 ? .semibold : .regular))
                    .lineLimit(1)
                Text("\(formatClock(take.start)) to \(formatClock(take.end)) · take \(number) of \(of)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 4)
            Text("\(Int((take.score * 100).rounded()))%")
                .font(.caption.monospacedDigit())
                .foregroundStyle(take.score >= 0.9 ? Color.green : Color.secondary)
                .help("How many of the line's words were heard")
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Drag onto the Final Cut timeline")
    }
}

/// A line no clip has yet, with a way to put the shot down for a pickup.
struct MissingLineRow: View {
    @ObservedObject var model: PanelModel
    let shot: Shot
    let storyboard: StoryboardSummary
    let hasClips: Bool

    private var isPickup: Bool { model.takesStatus(of: shot) == "pickup" }

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: "exclamationmark.circle")
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
            Text(hasClips ? "Not in any take yet." : "Drop clips in to find this line.")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer(minLength: 4)
            if hasClips {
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
}

/// Seconds as m:ss.s, for times inside a clip.
func formatClock(_ seconds: Double) -> String {
    let tenths = Int((max(seconds, 0) * 10).rounded())
    let minutes = tenths / 600
    let rest = Double(tenths % 600) / 10
    return String(format: "%d:%04.1f", minutes, rest)
}
