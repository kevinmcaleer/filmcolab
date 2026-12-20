import AVFoundation
import Foundation
import Speech
import FilmColabKit

/// How long a stretch each loudness reading covers, in seconds
private let levelWindow = 0.1
/// Loudness is measured this finely, to line cameras up by their sound (issue #611)
private let fineWindow = 0.02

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

    /// Clips waiting to be read, for the Footage tab's progress (issue #605)
    @Published private(set) var queue: [URL] = []
    private var running = false
    /// Where each clip's timecode starts, as Final Cut said when it was dragged in (issue #610)
    private var sourceStarts: [String: Double] = [:]
    private let store = TranscriptStore()

    static let mediaExtensions: Set<String> = ["mov", "mp4", "m4v", "mxf", "avi", "m4a", "wav", "aif", "aiff", "mp3", "caf"]

    init() {
        transcripts = store.loadAll()
    }

    /// Queues clips not read yet, or changed on disk since they were read.
    /// A folder stands for the clips inside it.
    func add(_ urls: [URL], sourceStarts starts: [String: Double] = [:]) {
        sourceStarts.merge(starts) { _, new in new }
        // A clip read before Final Cut told us its timecode learns it now
        for (index, record) in transcripts.enumerated() {
            if let start = starts[record.path], record.sourceStart != start {
                transcripts[index] = record.with(sourceStart: start)
                store.save(transcripts[index])
            }
        }
        let known = Dictionary(transcripts.map { ($0.path, $0) }, uniquingKeysWith: { _, last in last })
        let fresh = urls.flatMap { Self.clips(in: $0) }.filter { url in
            guard !queue.contains(url) else { return false }
            guard let record = known[url.path] else { return true }
            let stamp = Self.fileStamp(url)
            return record.isStale(fileSize: stamp.size, fileModified: stamp.modified)
        }
        guard !fresh.isEmpty else { return }
        if !running { batchDone = 0; batchTotal = 0 }
        queue += fresh
        batchTotal += fresh.count
        errorMessage = nil
        guard !running else { return }
        running = true
        Task { await runQueue() }
    }

    /// The clips a dropped or chosen item stands for: itself, or for a
    /// folder every clip inside it.
    static func clips(in url: URL) -> [URL] {
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder), isFolder.boolValue else {
            return mediaExtensions.contains(url.pathExtension.lowercased()) ? [url] : []
        }
        guard let walker = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil,
                                                          options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            return []
        }
        var found: [URL] = []
        for case let file as URL in walker where mediaExtensions.contains(file.pathExtension.lowercased()) {
            found.append(file)
        }
        return found.sorted { $0.path < $1.path }
    }

    /// A file's size and when it last changed, to notice a clip that was replaced.
    nonisolated static func fileStamp(_ url: URL) -> (size: Int?, modified: Double?) {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path) else { return (nil, nil) }
        return ((attributes[.size] as? NSNumber)?.intValue,
                (attributes[.modificationDate] as? Date)?.timeIntervalSince1970)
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
                let transcript = try await Self.transcribe(url).with(sourceStart: sourceStarts[url.path])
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
        let stamp = fileStamp(url)
        let recordedAt = await recordingTime(of: asset, at: url)
        let madeBy = await cameraOf(asset, fileName: url.lastPathComponent)
        func record(_ words: [TranscriptWord], quiet: [TimeSpan], sound: SoundEnvelope? = nil) -> Transcript {
            Transcript(clipName: url.deletingPathExtension().lastPathComponent, path: url.path,
                       duration: duration, words: words, frameRate: frameRate, width: width, height: height,
                       recordedAt: recordedAt, camera: madeBy, silences: quiet,
                       fileSize: stamp.size, fileModified: stamp.modified, sound: sound)
        }
        // A clip with no sound is still footage: B-roll, filed by hand (issue #605)
        guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else {
            return record([], quiet: silences(levels: [], window: levelWindow, words: [], duration: duration))
        }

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
        var words: [TranscriptWord] = []
        do {
            let result = try await recognize(request, with: recognizer)
            words = result.bestTranscription.segments.map {
                TranscriptWord(text: $0.substring, start: $0.timestamp, end: $0.timestamp + $0.duration)
            }
        } catch let error where isNoSpeech(error) {
            // Sound but nobody talking: kept, with no words
        }
        let fine = (try? await loudness(ofAudioAt: audio)) ?? []
        let levels = coarseLevels(fine, every: Int((levelWindow / fineWindow).rounded()))
        return record(words, quiet: silences(levels: levels, window: levelWindow, words: words, duration: duration),
                      sound: fine.isEmpty ? nil : SoundEnvelope(levels: fine, window: fineWindow))
    }

    /// The recogniser found nothing said, which is an answer, not a failure.
    private nonisolated static func isNoSpeech(_ error: Error) -> Bool {
        let error = error as NSError
        return error.domain == "kAFAssistantErrorDomain" && [203, 1110].contains(error.code)
    }

    /// When the clip was recorded: what the camera wrote, else the file's date.
    private nonisolated static func recordingTime(of asset: AVURLAsset, at url: URL) async -> Double? {
        if let item = try? await asset.load(.creationDate), let date = try? await item.load(.dateValue) {
            return date.timeIntervalSince1970
        }
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attributes?[.creationDate] as? Date)?.timeIntervalSince1970
    }

    /// The camera named in the file, else a guess from the file's name.
    private nonisolated static func cameraOf(_ asset: AVURLAsset, fileName: String) async -> String? {
        let items = (try? await asset.load(.commonMetadata)) ?? []
        var make: String?
        var model: String?
        if let item = AVMetadataItem.metadataItems(from: items, filteredByIdentifier: .commonIdentifierMake).first {
            make = try? await item.load(.stringValue)
        }
        if let item = AVMetadataItem.metadataItems(from: items, filteredByIdentifier: .commonIdentifierModel).first {
            model = try? await item.load(.stringValue)
        }
        return cameraName(make: make, model: model, fileName: fileName)
    }

    /// The loudness (RMS, 0 to 1) of each fiftieth of a second of a sound
    /// file, read at a low sample rate: enough to tell quiet from talking
    /// and to line two cameras up.
    private nonisolated static func loudness(ofAudioAt url: URL) async throws -> [Float] {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { return [] }
        let rate = 8000.0
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: rate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { return [] }
        reader.add(output)
        guard reader.startReading() else { return [] }
        let perWindow = Int(rate * fineWindow)
        var levels: [Float] = []
        var sum = 0.0
        var count = 0
        while let buffer = output.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
            let length = CMBlockBufferGetDataLength(block)
            guard length > 0 else { continue }
            var bytes = [UInt8](repeating: 0, count: length)
            guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: &bytes) == kCMBlockBufferNoErr else {
                continue
            }
            var offset = 0
            while offset + 1 < length {
                let sample = Int16(bitPattern: UInt16(bytes[offset]) | (UInt16(bytes[offset + 1]) << 8))
                let value = Double(sample) / 32768
                sum += value * value
                count += 1
                if count == perWindow {
                    levels.append(Float((sum / Double(count)).squareRoot()))
                    sum = 0
                    count = 0
                }
                offset += 2
            }
        }
        if count > perWindow / 2 {
            levels.append(Float((sum / Double(count)).squareRoot()))
        }
        return levels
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

/// The clips in an FCPXML dragged from Final Cut's browser: their media
/// files, where each one's timecode starts, and the event's name when given.
func droppedEvent(inFCPXML data: Data) -> DroppedEvent {
    droppedEvent(fromFCPXML: String(data: data, encoding: .utf8) ?? "")
}

extension DroppedEvent {
    var urls: [URL] { clips.map(\.url) }

    var sourceStarts: [String: Double] {
        var starts: [String: Double] = [:]
        for clip in clips {
            if let start = clip.sourceStart { starts[clip.url.path] = start }
        }
        return starts
    }
}
