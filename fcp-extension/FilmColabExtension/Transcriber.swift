import AVFoundation
import Foundation
import Speech
import FilmColabKit

/// Transcribes recorded clips on this Mac with Apple's on-device speech
/// recognition, so nothing is uploaded (issue #391). Transcripts are kept in
/// the extension's container, so a clip is only transcribed once.
@MainActor
final class TakesModel: ObservableObject {
    @Published private(set) var transcripts: [Transcript] = []
    /// The clip being transcribed, and how far through the queue we are
    @Published private(set) var working: String?
    @Published private(set) var batchDone = 0
    @Published private(set) var batchTotal = 0
    @Published var errorMessage: String?
    /// Clips we were handed but can't open (the panel is sandboxed): the
    /// folder to ask for with "Choose clips"
    @Published private(set) var needsAccessTo: URL?

    private var queue: [URL] = []
    private var running = false
    private let store = TranscriptStore()

    static let mediaExtensions: Set<String> = ["mov", "mp4", "m4v", "mxf", "avi", "m4a", "wav", "aif", "aiff", "mp3", "caf"]

    init() {
        transcripts = store.loadAll()
    }

    /// Queues clips not transcribed yet.
    func add(_ urls: [URL]) {
        let known = Set(transcripts.map(\.path))
        let fresh = urls.filter { Self.mediaExtensions.contains($0.pathExtension.lowercased()) }
            .filter { !known.contains($0.path) && !queue.contains($0) }
        guard !fresh.isEmpty else { return }
        if !running { batchDone = 0; batchTotal = 0 }
        queue += fresh
        batchTotal += fresh.count
        errorMessage = nil
        guard !running else { return }
        running = true
        Task { await runQueue() }
    }

    /// Forgets a clip's transcript.
    func remove(path: String) {
        transcripts.removeAll { $0.path == path }
        store.delete(path: path)
    }

    private func runQueue() async {
        defer { running = false; working = nil }
        guard await Self.authorize() else {
            errorMessage = "Speech recognition is off for FilmColab. Turn it on in System Settings > Privacy & Security > Speech Recognition."
            queue.removeAll()
            return
        }
        while !queue.isEmpty {
            let url = queue.removeFirst()
            working = url.deletingPathExtension().lastPathComponent
            do {
                let transcript = try await Self.transcribe(url)
                transcripts.removeAll { $0.path == transcript.path }
                transcripts.append(transcript)
                store.save(transcript)
            } catch TakesError.noAccess {
                needsAccessTo = url.deletingLastPathComponent()
                errorMessage = "FilmColab can't open \(url.lastPathComponent). Choose the clips to give it access."
            } catch {
                errorMessage = "Couldn't transcribe \(url.lastPathComponent). \(error.localizedDescription)"
            }
            batchDone += 1
        }
    }

    func accessGranted() {
        needsAccessTo = nil
    }

    private static func authorize() async -> Bool {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: return true
        case .denied, .restricted: return false
        default:
            return await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { status in
                    continuation.resume(returning: status == .authorized)
                }
            }
        }
    }

    enum TakesError: LocalizedError {
        case noAccess, noAudio, noRecognizer

        var errorDescription: String? {
            switch self {
            case .noAccess: return "FilmColab can't open it."
            case .noAudio: return "It has no sound."
            case .noRecognizer: return "On-device speech recognition isn't available for your language."
            }
        }
    }

    /// The clip's words with their times, recognised on this Mac only.
    nonisolated static func transcribe(_ url: URL) async throws -> Transcript {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard FileManager.default.isReadableFile(atPath: url.path) else { throw TakesError.noAccess }

        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        var frameRate: Double?
        var width: Int?
        var height: Int?
        if let video = try await asset.loadTracks(withMediaType: .video).first {
            let (rate, size) = try await video.load(.nominalFrameRate, .naturalSize)
            frameRate = Double(rate)
            width = Int(abs(size.width))
            height = Int(abs(size.height))
        }
        guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else { throw TakesError.noAudio }

        // Speech recognition reads audio files: take the sound out first
        let audio = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".m4a")
        defer { try? FileManager.default.removeItem(at: audio) }
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
            throw TakesError.noAudio
        }
        export.outputURL = audio
        export.outputFileType = .m4a
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            export.exportAsynchronously { continuation.resume() }
        }
        if let error = export.error { throw error }

        guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(),
              recognizer.supportsOnDeviceRecognition else { throw TakesError.noRecognizer }
        let request = SFSpeechURLRecognitionRequest(url: audio)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.taskHint = .dictation
        let result = try await recognize(request, with: recognizer)
        let words = result.bestTranscription.segments.map {
            TranscriptWord(text: $0.substring, start: $0.timestamp, end: $0.timestamp + $0.duration)
        }
        return Transcript(clipName: url.deletingPathExtension().lastPathComponent, path: url.path,
                          duration: duration, words: words, frameRate: frameRate, width: width, height: height)
    }

    private nonisolated static func recognize(_ request: SFSpeechURLRecognitionRequest,
                                              with recognizer: SFSpeechRecognizer) async throws -> SFSpeechRecognitionResult {
        let once = Once()
        return try await withCheckedThrowingContinuation { continuation in
            recognizer.recognitionTask(with: request) { result, error in
                if let error {
                    if once.claim() { continuation.resume(throwing: error) }
                } else if let result, result.isFinal {
                    if once.claim() { continuation.resume(returning: result) }
                }
            }
        }
    }
}

/// Lets a callback that may fire more than once resume a continuation once.
private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}

/// Transcripts as JSON files in Application Support, one per clip.
struct TranscriptStore {
    private var folder: URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        let folder = base.appendingPathComponent("Transcripts", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private func file(for path: String) -> URL? {
        let name = Data(path.utf8).base64EncodedString()
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-")
        return folder?.appendingPathComponent(String(name.suffix(120)) + ".json")
    }

    func loadAll() -> [Transcript] {
        guard let folder, let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else {
            return []
        }
        return files.filter { $0.pathExtension == "json" }
            .compactMap { try? JSONDecoder().decode(Transcript.self, from: Data(contentsOf: $0)) }
            .sorted { $0.clipName < $1.clipName }
    }

    func save(_ transcript: Transcript) {
        guard let file = file(for: transcript.path), let data = try? JSONEncoder().encode(transcript) else { return }
        try? data.write(to: file, options: .atomic)
    }

    func delete(path: String) {
        guard let file = file(for: path) else { return }
        try? FileManager.default.removeItem(at: file)
    }
}

/// The clips in an FCPXML dragged from Final Cut's browser: their media files.
func mediaURLs(inFCPXML data: Data) -> [URL] {
    guard let text = String(data: data, encoding: .utf8) else { return [] }
    let pattern = #"src="(file://[^"]+)""#
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
    let range = NSRange(text.startIndex..., in: text)
    var seen = Set<URL>()
    return regex.matches(in: text, range: range).compactMap { match -> URL? in
        guard let found = Range(match.range(at: 1), in: text) else { return nil }
        let raw = String(text[found]).replacingOccurrences(of: "&amp;", with: "&")
        guard let url = URL(string: raw), seen.insert(url).inserted else { return nil }
        return url
    }
}
