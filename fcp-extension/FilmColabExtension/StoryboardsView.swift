import SwiftUI
import FilmColabKit

/// Every project the account can open, with a filter.
struct StoryboardsView: View {
    @ObservedObject var model: PanelModel
    @State private var filter = ""

    private var shown: [StoryboardSummary] {
        let term = filter.trimmingCharacters(in: .whitespaces)
        guard !term.isEmpty else { return model.storyboards }
        return model.storyboards.filter { $0.title.localizedCaseInsensitiveContains(term) }
    }

    var body: some View {
        PanelHeader(title: "Projects", subtitle: model.account.map { "Logged in as \($0.displayName)" }) {
            RefreshButton(model: model)
            Menu {
                Button("Log out", action: model.signOut)
            } label: {
                Image(systemName: "person.crop.circle")
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .help("Account")
            .accessibilityLabel("Account")
        }
        TextField("Find a project", text: $filter)
            .textFieldStyle(.roundedBorder)
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        Divider()

        if model.storyboards.isEmpty && !model.isLoading {
            EmptyMessage(title: "No projects yet",
                         detail: "Projects you make or are shared with you in FilmColab show here.")
        } else if shown.isEmpty && !filter.isEmpty {
            EmptyMessage(title: "No projects match \u{201C}\(filter)\u{201D}", detail: nil)
        } else {
            List(shown) { storyboard in
                Button { model.open(storyboard) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(storyboard.title)
                                .lineLimit(1)
                            if let description = storyboard.description, !description.isEmpty {
                                Text(description)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        Spacer()
                        if let seconds = storyboard.durationSeconds, seconds > 0 {
                            Text(formatLength(seconds))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                        Image(systemName: "chevron.right")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .listStyle(.inset)
        }
    }
}

struct EmptyMessage: View {
    let title: String
    let detail: String?

    var body: some View {
        VStack(spacing: 6) {
            Spacer()
            Text(title)
                .font(.headline)
            if let detail {
                Text(detail)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            Spacer()
        }
        .padding(24)
        .frame(maxWidth: .infinity)
    }
}
