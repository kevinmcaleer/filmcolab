import SwiftUI

/// The small app that carries the Final Cut Pro extension. Opening it once
/// from /Applications registers the extension with macOS.
@main
struct FilmColabApp: App {
    var body: some Scene {
        WindowGroup {
            WelcomeView()
                .frame(width: 440)
                .fixedSize()
        }
        .windowResizability(.contentSize)
    }
}

struct WelcomeView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("FilmColab for Final Cut Pro")
                .font(.title2.weight(.semibold))
            Text("The FilmColab panel is ready. To open it:")
            VStack(alignment: .leading, spacing: 6) {
                Text("1. Open Final Cut Pro.")
                Text("2. Choose Window > Extensions > FilmColab.")
                Text("3. Log in with your server address and an API token from your FilmColab profile page.")
            }
            .fixedSize(horizontal: false, vertical: true)
            Text("Keep this app in your Applications folder. You can quit it now.")
                .foregroundStyle(.secondary)
            HStack {
                Spacer()
                Button("Quit") { NSApplication.shared.terminate(nil) }
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
    }
}
