import SwiftUI
import FilmColabKit

/// What the panel shows for an open project.
enum ProjectTab: String, CaseIterable, Identifiable {
    case shots, script, teleprompter

    var id: String { rawValue }

    var title: String {
        switch self {
        case .shots: return "Shots"
        case .script: return "Script"
        case .teleprompter: return "Teleprompter"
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
