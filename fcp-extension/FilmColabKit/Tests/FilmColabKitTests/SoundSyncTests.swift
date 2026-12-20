import XCTest
@testable import FilmColabKit

final class SoundSyncTests: XCTestCase {
    /// Loudness that never repeats, the same every run.
    private func noise(_ count: Int, seed: UInt64 = 7) -> [Float] {
        var state = seed
        var levels: [Float] = []
        var level: Float = 0.2
        for _ in 0..<count {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            // Mostly new each window, so only the right shift lines two copies up
            level = 0.6 * level + 0.4 * Float((state >> 33) % 1000) / 1000
            levels.append(level)
        }
        return levels
    }

    private let script = "today we build a robot arm from a pico and three small servos that cost ten pounds in total so grab your soldering iron and follow along"

    private func record(_ name: String, from: Double, camera: String, sound: SoundEnvelope?) -> Transcript {
        let words = script.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: from + Double(index), end: from + Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: 60, words: words, frameRate: 25,
                          width: 1920, height: 1080, camera: camera, silences: [], sound: sound)
    }

    func testAnEnvelopeIsKeptSmallAndReadBack() throws {
        let envelope = SoundEnvelope(levels: [0, 0.25, 1, 2, -1], window: 0.02)
        XCTAssertEqual(envelope.values, [0, 128, 255, 255, 0])
        XCTAssertEqual(envelope.levels.count, 8, "five bytes as text")
        let saved = try JSONEncoder().encode(envelope)
        XCTAssertEqual(try JSONDecoder().decode(SoundEnvelope.self, from: saved), envelope)
        XCTAssertEqual(SoundEnvelope(window: 0.02, levels: "not base64!").values, [])
    }

    func testFineLevelsBecomeTheCoarseOnesSilenceIsReadFrom() {
        XCTAssertEqual(coarseLevels([3, 4, 0, 0, 1, 1, 1, 1], every: 2).map { ($0 * 1000).rounded() / 1000 },
                       [3.536, 0, 1, 1])
        XCTAssertEqual(coarseLevels([1, 1, 1, 1, 1], every: 4), [1], "a short tail is dropped")
        XCTAssertEqual(coarseLevels([1, 1, 1, 1, 1, 1, 1], every: 4), [1, 1], "a tail over half a window is kept")
        XCTAssertEqual(coarseLevels([1, 2], every: 1), [1, 2])
        XCTAssertEqual(coarseLevels([2], every: 5), [2])
        XCTAssertEqual(coarseLevels([], every: 5), [])
    }

    func testTheSoundSaysExactlyHowFarApartTwoCamerasStarted() throws {
        // The second camera started 4.34 seconds (217 windows) after the first, and is a little quieter
        let heard = noise(3000)
        let first = SoundEnvelope(levels: heard, window: 0.02)
        let second = SoundEnvelope(levels: heard.dropFirst(217).map { $0 * 0.6 }, window: 0.02)
        XCTAssertEqual(try XCTUnwrap(tightenLag(first: first, second: second, near: 4.2)), 4.34, accuracy: 0.005)
        XCTAssertEqual(try XCTUnwrap(tightenLag(first: second, second: first, near: -4.5)), -4.34, accuracy: 0.005)
        XCTAssertNil(tightenLag(first: first, second: second, near: 9), "too far from the first estimate to find")

        // Different sound, or too little of it, is not trusted
        let other = SoundEnvelope(levels: noise(3000, seed: 99), window: 0.02)
        XCTAssertNil(tightenLag(first: first, second: other, near: 4.2))
        let short = SoundEnvelope(levels: Array(heard.dropFirst(217).prefix(100)), window: 0.02)
        XCTAssertNil(tightenLag(first: first, second: short, near: 4.34))
        XCTAssertNil(tightenLag(first: first, second: SoundEnvelope(levels: heard, window: 0.1), near: 0))
        XCTAssertNil(tightenLag(first: first, second: SoundEnvelope(levels: [], window: 0.02), near: 0))
        let flat = SoundEnvelope(levels: [Float](repeating: 0.5, count: 3000), window: 0.02)
        XCTAssertNil(tightenLag(first: flat, second: flat, near: 0))
    }

    func testAnglesStartWhereTheSoundSaysWhenBothClipsHaveIt() {
        let heard = noise(3000)
        // The words put the phone 4.3 seconds after the main camera; the sound says 4.34
        let main = record("Main", from: 10, camera: "Sony ILCE-7M4", sound: SoundEnvelope(levels: heard, window: 0.02))
        let phone = record("Phone", from: 5.7, camera: "iPhone 16 Pro",
                           sound: SoundEnvelope(levels: Array(heard.dropFirst(217)), window: 0.02))
        let exact = AngleFinder().groups([main, phone])
        XCTAssertEqual(exact.first?.members.map(\.clipName), ["Main", "Phone"])
        XCTAssertEqual(exact.first?.members.last?.start ?? 0, 4.34, accuracy: 0.005)

        // A clip read before the sound was kept stays where its words put it
        let old = record("Phone", from: 5.7, camera: "iPhone 16 Pro", sound: nil)
        XCTAssertEqual(AngleFinder().groups([main, old]).first?.members.last?.start ?? 0, 4.3, accuracy: 0.05)

        // Sound that does not agree is ignored
        let wrong = record("Phone", from: 5.7, camera: "iPhone 16 Pro",
                           sound: SoundEnvelope(levels: noise(3000, seed: 3), window: 0.02))
        XCTAssertEqual(AngleFinder().groups([main, wrong]).first?.members.last?.start ?? 0, 4.3, accuracy: 0.05)

        XCTAssertEqual(main.with(sourceStart: 12).sound, main.sound, "the sound stays with the record")
    }
}
