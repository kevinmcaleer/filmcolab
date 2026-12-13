import SwiftUI
import FilmColabKit

/// "Pair a phone": a QR code the phone scans to become this project's
/// mirrored teleprompter display (issue #341).
struct PairPhoneView: View {
    @ObservedObject var model: PanelModel
    let storyboard: StoryboardSummary
    let close: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Text("Pair a phone")
                    .font(.headline)
                Spacer()
                Button(action: close) {
                    Image(systemName: "xmark")
                }
                .buttonStyle(.borderless)
                .keyboardShortcut(.cancelAction)
                .help("Close")
                .accessibilityLabel("Close")
            }

            if let pairing = model.pairing {
                TimelineView(.periodic(from: .now, by: 15)) { context in
                    content(for: pairing, now: context.date)
                }
            } else if model.isPairing {
                ProgressView("Making a pairing code…")
                    .controlSize(.small)
                    .frame(height: 240)
            } else {
                Text(model.pairingError ?? "Couldn't make a pairing code. Try again.")
                    .font(.callout)
                    .multilineTextAlignment(.center)
                    .frame(height: 120)
            }

            HStack {
                Spacer()
                Button("New code") { model.makePairing(for: storyboard) }
                    .disabled(model.isPairing)
                Button("Done", action: close)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(16)
        .frame(width: 300)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
        .shadow(radius: 12)
    }

    @ViewBuilder
    private func content(for pairing: Pairing, now: Date) -> some View {
        if pairing.isExpired(at: now) {
            Text("This code has expired. Make a new one.")
                .font(.callout)
                .frame(height: 120)
        } else {
            if let image = qrCodeImage(for: pairing.absoluteURL) {
                Image(nsImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 220, height: 220)
                    .padding(8)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 6))
                    .accessibilityLabel("QR code for the teleprompter display")
            }
            Text("Scan this with your phone's camera to open the script as a mirrored teleprompter display. It follows the controls here.")
                .font(.callout)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Text(expiryText(pairing, now: now))
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(pairing.absoluteURL)
                .font(.caption2.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .truncationMode(.middle)
                .textSelection(.enabled)
        }
    }

    private func expiryText(_ pairing: Pairing, now: Date) -> String {
        guard let expires = pairing.expiresAt else { return "The code works once." }
        let minutes = max(Int((expires.timeIntervalSince(now) / 60).rounded(.up)), 1)
        return "The code works once and expires in \(countOf(minutes, "minute"))."
    }
}
