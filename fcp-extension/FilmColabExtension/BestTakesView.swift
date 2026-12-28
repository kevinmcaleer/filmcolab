import SwiftUI
import FilmColabKit

/// Stanley's pick of the best take of each line said more than once (issue
/// #679). Only a suggestion: the editor ticks the picks to use, and a take
/// chosen by hand is left alone unless ticked.
struct BestTakesSheet: View {
    @ObservedObject var footage: FootageModel
    let onAsk: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Best takes", systemImage: "star.bubble")
                    .font(.headline)
                Spacer()
                Button("Close", action: onClose)
                    .keyboardShortcut(.cancelAction)
            }
            step
        }
        .padding(16)
        .frame(minWidth: 520, idealWidth: 600, minHeight: 400, idealHeight: 560)
    }

    @ViewBuilder
    private var step: some View {
        switch footage.takeStep {
        case .idle:
            start(nil)
        case .failed(let message):
            start(message)
        case .asking:
            VStack(spacing: 10) {
                Spacer()
                ProgressView()
                Text("Stanley is listening to your takes")
                Spacer()
            }
            .frame(maxWidth: .infinity)
        case .review:
            review
        case .done(let message):
            VStack(alignment: .leading, spacing: 12) {
                Text(message)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Spacer()
                    Button("Done") {
                        footage.resetBestTakes()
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
            Text("The Footage tab keeps the last complete take of each line. Stanley compares every take of a line you said more than once, by what was heard: stumbles, filler words, long pauses and pace. He picks the one that will sound best and says why. Only the words are sent, on your own AI key.")
                .fixedSize(horizontal: false, vertical: true)
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Compare the takes", action: onAsk)
                    .keyboardShortcut(.defaultAction)
            }
            Spacer()
        }
    }

    private func use(_ suggestion: BestTakeSuggestion) -> Binding<Bool> {
        Binding(
            get: { footage.usePicks.contains(suggestion.id) },
            set: { on in
                if on { footage.usePicks.insert(suggestion.id) } else { footage.usePicks.remove(suggestion.id) }
            })
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: 8) {
            let differ = footage.takeSuggestions.filter { !$0.agrees }.count
            Text(differ == 0 ? "Stanley agrees with every keeper." : "Stanley would change \(differ == 1 ? "1 keeper" : "\(differ) keepers"). Untick any you want to leave as they are.")
                .font(.caption)
                .foregroundStyle(.secondary)
            List(footage.takeSuggestions) { suggestion in
                Toggle(isOn: use(suggestion)) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(suggestion.line)
                            .font(.callout)
                            .lineLimit(2)
                        let take = suggestion.takes[suggestion.suggested]
                        Text(suggestion.agrees
                             ? "Keeps take \(suggestion.suggested + 1) of \(suggestion.takes.count), as now"
                             : "Take \(suggestion.suggested + 1) of \(suggestion.takes.count) (\(take.clip))"
                                + (suggestion.current.map { " instead of take \($0 + 1)" } ?? ""))
                            .font(.caption.weight(.semibold))
                        if !suggestion.why.isEmpty {
                            Text(suggestion.why)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if footage.isChosenByHand(suggestion.key) {
                            Text("You chose this line's keeper by hand")
                                .font(.caption)
                                .foregroundStyle(.orange)
                        }
                    }
                }
                .toggleStyle(.checkbox)
                .disabled(suggestion.agrees)
                .padding(.vertical, 2)
            }
            .listStyle(.inset)
            HStack {
                Button("Start again") { footage.resetBestTakes() }
                Spacer()
                Button(footage.usePicks.count == 1 ? "Use 1 pick" : "Use \(footage.usePicks.count) picks") {
                    footage.usePickedTakes()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(footage.usePicks.isEmpty)
            }
        }
    }
}
