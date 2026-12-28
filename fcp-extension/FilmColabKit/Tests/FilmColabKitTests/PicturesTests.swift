import XCTest
@testable import FilmColabKit

/// Pictures from silent clips (issue #678).
final class PicturesTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Intro", shots: [
            Shot(id: 10, title: "Hello to camera", markdownContent: "Today we finish the duck."),
        ]),
        StoryboardScene(id: 2, title: "Building the legs", shots: [
            Shot(id: 20, title: "Fit the servo", cameraDirection: "CLOSE UP", markdownContent: "Two screws on the workbench."),
            Shot(id: 21, title: "Range test on the computer"),
        ]),
    ])

    private func record(_ name: String, words: Int, duration: Double = 30) -> Transcript {
        let said = (0..<words).map { TranscriptWord(text: "word", start: Double($0), end: Double($0) + 0.5) }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: said)
    }

    func testSilentClipsWantPictures() {
        XCTAssertTrue(wantsPictures(record("A", words: 0)))
        XCTAssertTrue(wantsPictures(record("B", words: StillsPlan.fewWords - 1)))
        XCTAssertFalse(wantsPictures(record("C", words: StillsPlan.fewWords)))
        XCTAssertFalse(wantsPictures(record("D", words: 0, duration: 0)))
    }

    func testStillsAreSpreadThroughTheClip() {
        XCTAssertEqual(stillTimes(duration: 40), [5, 15, 25, 35])
        XCTAssertEqual(stillTimes(duration: 3), [1.5])
        XCTAssertEqual(stillTimes(duration: 10, count: 2), [2.5, 7.5])
        XCTAssertTrue(stillTimes(duration: 0).isEmpty)
        XCTAssertTrue(stillTimes(duration: 10, count: 0).isEmpty)
    }

    private func clip(_ key: String, frames: Int) -> ClipForBrief {
        ClipForBrief(key: key, name: key, seconds: 10, transcript: "",
                     frames: (0..<frames).map { BriefFrame(seconds: Double($0), jpeg: "AAAA") })
    }

    func testBatchesHoldAtMost32Pictures() {
        let framed = (0..<10).map { clip("\($0)", frames: 4) }
        XCTAssertEqual(briefBatches(framed).map(\.count), [8, 2])
        let mixed = [clip("a", frames: 0), clip("b", frames: 4), clip("c", frames: 0)]
        XCTAssertEqual(briefBatches(mixed, pictures: 4).map(\.count), [3])
        XCTAssertEqual(briefBatches(mixed, pictures: 3).map { $0.map(\.key) }, [["a"], ["b", "c"]])
        let words = (0..<45).map { clip("\($0)", frames: 0) }
        XCTAssertEqual(briefBatches(words).map(\.count), [20, 20, 5])
    }

    func testFramesAreSentWithTheClip() throws {
        let sent = try JSONEncoder().encode(clip("a", frames: 1))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        let frames = try XCTUnwrap(object["frames"] as? [[String: Any]])
        XCTAssertEqual(frames.first?["jpeg"] as? String, "AAAA")
        XCTAssertEqual(frames.first?["seconds"] as? Double, 0)
        let plain = ClipForBrief(key: "b", name: "b", seconds: 1, transcript: "hi")
        XCTAssertEqual(plain.with(frames: [BriefFrame(seconds: 2, jpeg: "B")]).frames.count, 1)
        XCTAssertEqual(plain.with(frames: []).transcript, "hi")
    }

    func testTheLineBeforeSending() {
        let clips = [clip("a", frames: 0), clip("b", frames: 4), clip("c", frames: 4)]
        XCTAssertEqual(askLine(clips: clips, microdollars: 31_000, modelLabel: "Claude Haiku 5.5"),
                       "Stanley will read 3 clips and look at 4 pictures from each of 2 silent ones: about $0.03 with Claude Haiku 5.5, on your own key.")
        XCTAssertEqual(askLine(clips: [clip("a", frames: 1)], microdollars: 900, modelLabel: nil),
                       "Stanley will read 1 clip and look at 1 picture from a silent one: under 1 cent, on your own key.")
        XCTAssertEqual(askLine(clips: [clip("a", frames: 4), clip("b", frames: 2)], microdollars: 10_000, modelLabel: nil),
                       "Stanley will read 2 clips and look at 6 pictures from 2 silent ones: about $0.01, on your own key.")
    }

    func testEstimateReply() throws {
        let connected = try JSONDecoder().decode(BriefEstimate.self, from: Data("""
        {"connected": true, "estimate_microdollars": 1200, "pictures": 8, "model_label": "Claude Haiku 5.5"}
        """.utf8))
        XCTAssertEqual(connected, BriefEstimate(connected: true, estimateMicrodollars: 1200, pictures: 8,
                                                modelLabel: "Claude Haiku 5.5"))
        let not = try JSONDecoder().decode(BriefEstimate.self, from: Data(#"{"connected": false}"#.utf8))
        XCTAssertFalse(not.connected)
        XCTAssertNil(not.estimateMicrodollars)
    }

    func testLabelsFindTheShot() throws {
        let brief = try XCTUnwrap(pictureLabelBrief(labels: ["workbench", "screws", "tool"], outline: outline))
        XCTAssertEqual(brief.summary, "Looks like workbench, screws, tool")
        XCTAssertEqual(brief.sceneID, 2)
        XCTAssertEqual(brief.shotID, 20)
        XCTAssertEqual(brief.confidence, 0.6)
        XCTAssertEqual(brief.onDevice, true)
        XCTAssertTrue(brief.reason.contains("Fit the servo"))
        let one = try XCTUnwrap(pictureLabelBrief(labels: ["computer", "desk"], outline: outline))
        XCTAssertEqual(one.shotID, 21)
        XCTAssertEqual(one.confidence, 0.5)
    }

    func testLabelsThatMatchNothingStillSaySoAndFileNothing() throws {
        let brief = try XCTUnwrap(pictureLabelBrief(labels: ["sky", "cloud", "mountain", "tree", "grass"], outline: outline))
        XCTAssertEqual(brief.summary, "Looks like sky, cloud, mountain, tree")
        XCTAssertNil(brief.sceneID)
        XCTAssertNil(pictureLabelBrief(labels: [], outline: outline))
    }

    func testATieBetweenScenesFilesNothing() throws {
        let tied = StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Soldering"), StoryboardScene(id: 2, title: "More soldering"),
        ])
        let brief = try XCTUnwrap(pictureLabelBrief(labels: ["soldering iron"], outline: tied))
        XCTAssertNil(brief.sceneID)
    }

    func testPictureGuessesAreMarkedAsSuch() throws {
        let clip = ClipMatch(path: "/Clips/B.mov", clipName: "B", duration: 10)
        let guesses = clipGuesses([clip], outline: outline, briefs: [
            clip.path: ClipBrief(summary: "Looks like workbench", sceneID: 2, shotID: 20, confidence: 0.5, onDevice: true),
        ])
        XCTAssertEqual(guesses[clip.path]?.source, .pictures)
        XCTAssertEqual(guesses[clip.path]?.assignment, ClipAssignment(sceneID: 2, shotID: 20))
    }

    func testABriefKeptBeforePicturesStillReads() throws {
        let old = try JSONDecoder().decode(ClipBrief.self, from: Data("""
        {"summary": "Fits the servo", "scene_id": 2, "shot_id": null, "confidence": 0.8, "reason": "servo"}
        """.utf8))
        XCTAssertNil(old.onDevice)
        let saved = try JSONEncoder().encode(ClipBrief(summary: "Looks like sky", onDevice: true))
        XCTAssertEqual(try JSONDecoder().decode(ClipBrief.self, from: saved).onDevice, true)
    }

    func testTheEstimateCall() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/brief/estimate"] = (200, """
        {"connected": true, "estimate_microdollars": 5000, "pictures": 4, "model_label": "Claude Haiku 5.5"}
        """)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let estimate = try await client.footageBriefEstimate(storyboardID: 7, clips: [clip("a", frames: 4)])
        XCTAssertEqual(estimate.pictures, 4)
        let request = try XCTUnwrap(stub.requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        let body = try XCTUnwrap(request.httpBody)
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: [[String: Any]]])
        XCTAssertEqual((sent["clips"]?.first?["frames"] as? [Any])?.count, 4)
    }
}
