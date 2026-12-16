import SwiftUI
import FilmColabKit

/// What the panel shows for an open project.
enum ProjectTab: String, CaseIterable, Identifiable {
    case shots, script, teleprompter, takes, footage

    var id: String { rawValue }

    var title: String {
        switch self {
        case .shots: return "Shots"
        case .script: return "Script"
        case .teleprompter: return "Teleprompter"
        case .takes: return "Takes"
        case .footage: return "Footage"
        }
    }
}

/// The teleprompter page in controller mode: the scrolling script and its
/// controls, in the same remote-control room as a paired phone (issue #340).
struct TeleprompterTab: View {
    @ObservedObject var model: PanelModel
    let storyboard: StoryboardSummary
    @State private var showingPairing = false

    var body: some View {
        HStack(spacing: 8) {
            Text("Controls here drive every paired phone.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            Spacer(minLength: 4)
            Button {
                showingPairing = true
                model.makePairing(for: storyboard)
            } label: {
                Label("Pair a phone", systemImage: "qrcode")
            }
            .help("Show a QR code your phone can scan to become the teleprompter display")
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        Divider()
        ZStack {
            HostedPageView(page: model.teleprompterPage)
            if showingPairing {
                Color.black.opacity(0.25)
                    .onTapGesture { showingPairing = false }
                    .accessibilityHidden(true)
                PairPhoneView(model: model, storyboard: storyboard) { showingPairing = false }
            }
        }
    }
}

/// A tile over the Script tab to drag what the page offered (notes as
/// markers) onto the Final Cut timeline, with a way to put it away (#384).
struct HostDropTile: View {
    @ObservedObject var model: PanelModel
    let drop: HostDrop

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: drop.symbol)
                .foregroundStyle(drop.isTitle ? Color.accentColor : .red)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(drop.heading)
                    .font(.headline)
                Text(drop.detail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 4)
            Button {
                model.hostDrop = nil
            } label: {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help("Close")
            .accessibilityLabel("Close")
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: .windowBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder((drop.isTitle ? Color.accentColor : Color.red).opacity(0.7),
                                                                 style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        .shadow(color: .black.opacity(0.2), radius: 6, y: 2)
        .padding(10)
        .onDrag { model.dragProvider(for: drop) }
        .help("Drag onto the Final Cut timeline")
        .accessibilityElement(children: .combine)
        .accessibilityHint("Drag onto the Final Cut timeline")
    }
}

private extension HostDrop {
    var isTitle: Bool {
        if case .title = self { return true }
        return false
    }

    var symbol: String { isTitle ? "textformat" : "bookmark.fill" }
}
