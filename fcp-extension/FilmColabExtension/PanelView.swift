import SwiftUI
import FilmColabKit

/// The panel's root: sign in, pick a project, then browse its scenes and shots.
struct PanelView: View {
    @ObservedObject var model: PanelModel

    var body: some View {
        VStack(spacing: 0) {
            switch model.screen {
            case .signIn:
                SignInView(model: model)
            case .storyboards:
                StoryboardsView(model: model)
            case .outline(let storyboard):
                OutlineView(model: model, storyboard: storyboard)
            }
            if let message = model.errorMessage {
                ErrorBar(message: message) { model.errorMessage = nil }
            }
        }
        .frame(minWidth: 320, minHeight: 360)
    }
}

/// A title bar with an optional back button and a refresh button.
struct PanelHeader<Trailing: View>: View {
    let title: String
    var subtitle: String?
    var back: (() -> Void)?
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 8) {
            if let back {
                Button(action: back) {
                    Image(systemName: "chevron.left")
                }
                .buttonStyle(.borderless)
                .help("All projects")
                .accessibilityLabel("All projects")
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.headline)
                    .lineLimit(1)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            trailing
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }
}

struct RefreshButton: View {
    @ObservedObject var model: PanelModel

    var body: some View {
        if model.isLoading {
            ProgressView()
                .controlSize(.small)
                .accessibilityLabel("Loading…")
        } else {
            Button(action: model.refresh) {
                Image(systemName: "arrow.clockwise")
            }
            .buttonStyle(.borderless)
            .keyboardShortcut("r", modifiers: .command)
            .help("Refresh")
            .accessibilityLabel("Refresh")
        }
    }
}

struct ErrorBar: View {
    let message: String
    let dismiss: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
            Text(message)
                .font(.callout)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action: dismiss) {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help("Dismiss")
            .accessibilityLabel("Dismiss")
        }
        .padding(10)
        .background(.bar)
    }
}
