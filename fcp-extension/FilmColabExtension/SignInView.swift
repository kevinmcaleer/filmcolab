import SwiftUI

/// Log in with a server address and a personal API token.
struct SignInView: View {
    @ObservedObject var model: PanelModel
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Log in to FilmColab")
                        .font(.title3.weight(.semibold))
                    Text("See your scenes and shots beside the timeline.")
                        .foregroundStyle(.secondary)
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("Server")
                        .font(.callout.weight(.medium))
                    TextField(PanelModel.defaultServer, text: $model.serverText)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("Server")
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("API token")
                        .font(.callout.weight(.medium))
                    SecureField("fc_…", text: $model.tokenText)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("API token")
                        .onSubmit { if model.canSignIn { model.signIn() } }
                    Text("Make one under API tokens on your profile page. The panel keeps it in your keychain.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let profile = model.profileURL {
                        Button("Open your profile page") { openURL(profile) }
                            .buttonStyle(.link)
                            .font(.caption)
                    }
                }

                HStack {
                    Spacer()
                    if model.isLoading {
                        ProgressView().controlSize(.small)
                    }
                    Button("Log in", action: model.signIn)
                        .keyboardShortcut(.defaultAction)
                        .disabled(!model.canSignIn)
                }
            }
            .padding(16)
        }
    }
}
