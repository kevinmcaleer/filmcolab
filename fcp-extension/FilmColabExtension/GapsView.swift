import SwiftUI
import FilmColabKit

/// What still needs filming (issue #705): see the cost, then tick the gaps
/// to keep. Each kept gap becomes a pickup shot on the Shoot page.
struct GapsSheet: View {
    @ObservedObject var footage: FootageModel
    let outline: StoryboardOutline?
    let onCost: () -> Void
    let onFind: () -> Void
    let onAdd: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Find what's missing", systemImage: "rectangle.dashed")
                    .font(.headline)
                Spacer()
                Button("Close", action: onClose)
                    .keyboardShortcut(.cancelAction)
            }
            step
        }
        .padding(16)
        .frame(minWidth: 520, idealWidth: 580, minHeight: 400, idealHeight: 560)
    }

    @ViewBuilder
    private var step: some View {
        switch footage.gapStep {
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
                    Button("Back") { footage.resetGaps() }
                    Spacer()
                    Button("Check", action: onFind)
                        .keyboardShortcut(.defaultAction)
                }
                Spacer()
            }
        case .finding:
            waiting("Stanley is comparing your footage with the plan. This can take a minute.")
        case .review:
            review
        case .adding:
            waiting("Adding the pickup shots")
        case .added(let message):
            VStack(alignment: .leading, spacing: 12) {
                Text(message)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Spacer()
                    Button("Done") {
                        footage.resetGaps()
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
            Text("Stanley compares the plan, with the clips filed under each shot, against what is said and seen in your clips. He lists what the viewer would miss: something talked about but never shown, a missing hook or ending, a jump cut that needs a cutaway, or a shot with no footage. You choose which ones become pickup shots.")
                .fixedSize(horizontal: false, vertical: true)
            Text("Ask Stanley about silent clips first, so he knows what is in them.")
                .font(.caption)
                .foregroundStyle(.secondary)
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

    private func kept(_ gap: FootageGap) -> Binding<Bool> {
        Binding(
            get: { footage.keptGaps.contains(gap.id) },
            set: { on in
                if on { footage.keptGaps.insert(gap.id) } else { footage.keptGaps.remove(gap.id) }
            })
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(footage.gaps.count == 1 ? "1 gap" : "\(footage.gaps.count) gaps"), most important first. Untick any you don't want to film.")
                .font(.caption)
                .foregroundStyle(.secondary)
            List(footage.gaps) { gap in
                Toggle(isOn: kept(gap)) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(gap.kindLabel)
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(Capsule().fill(Color.orange.opacity(0.18)))
                            Text(gap.title)
                                .font(.callout)
                            if !gap.direction.isEmpty {
                                Text(gap.direction)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        if let outline {
                            Text(gapPlace(gap, in: outline))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if !gap.why.isEmpty {
                            Text(gap.why)
                                .font(.caption)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .toggleStyle(.checkbox)
                .padding(.vertical, 2)
            }
            .listStyle(.inset)
            HStack {
                Button("Start again") { footage.resetGaps() }
                Spacer()
                let count = footage.keptGaps.count
                Button(count == 1 ? "Add 1 pickup shot" : "Add \(count) pickup shots", action: onAdd)
                    .keyboardShortcut(.defaultAction)
                    .disabled(count == 0)
            }
        }
    }
}
