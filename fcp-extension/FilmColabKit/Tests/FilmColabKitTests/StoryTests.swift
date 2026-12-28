import XCTest
@testable import FilmColabKit

/// A story drafted from the footage (issue #680).
final class StoryTests: XCTestCase {
    private func word(_ text: String, _ start: Double) -> TranscriptWord {
        TranscriptWord(text: text, start: start, end: start + 0.4)
    }

    func testWordsAreGroupedWithTheirTimes() {
        let words = [word("so", 0), word("the", 0.5), word("leg", 1), word("wobbles", 4), word("again", 4.5)]
        XCTAssertEqual(timedTranscript(words), "[0:00] so the leg\n[0:04] wobbles again")
        let steady = (0..<40).map { word("w\($0)", Double($0)) }
        let lines = timedTranscript(steady).split(separator: "\n")
        XCTAssertEqual(lines.count, 3)
        XCTAssertTrue(lines[1].hasPrefix("[0:15] w15"))
        XCTAssertEqual(timedTranscript([]), "")
    }

    func testALongTranscriptKeepsItsStartAndEnd() {
        let words = (0..<3000).map { word("word\($0)", Double($0) * 2) }
        let text = timedTranscript(words, limit: 400)
        XCTAssertLessThanOrEqual(text.count, 403)
        XCTAssertTrue(text.hasPrefix("[0:00] word0"))
        XCTAssertTrue(text.contains("\n…\n"))
        XCTAssertTrue(text.hasSuffix("word2999"))
    }

    func testAStoryClipCarriesItsSummary() {
        let record = Transcript(clipName: "C0002", path: "/Clips/C0002.mov", duration: 40, words: [word("hi", 1)])
        let clip = StoryClip.from(record, brief: ClipBrief(summary: "The duck walking"))
        XCTAssertEqual(clip, StoryClip(key: "/Clips/C0002.mov", name: "C0002", seconds: 40,
                                       summary: "The duck walking", transcript: "[0:01] hi"))
        XCTAssertEqual(StoryClip.from(record, brief: nil).summary, "")
    }

    func testClipLinesAreReadBack() {
        let text = """
        // Clip: C0002_walk 0:10-0:22
        // clip: C0001 1:02:03-1:02:10.5
        // Clip: bad 0:30-0:10
        // Clip: nope
        // Clip: C9 0:99-1:00
        Some words. // Clip: not a comment line 0:01-0:02
        """
        XCTAssertEqual(clipRefs(in: text), [
            ClipRef(name: "C0002_walk", span: TimeSpan(start: 10, end: 22)),
            ClipRef(name: "C0001", span: TimeSpan(start: 3723, end: 3730.5)),
        ])
        XCTAssertTrue(clipRefs(in: nil).isEmpty)
        XCTAssertEqual(clipRefName("  C0002   walk "), "C0002_walk")
    }

    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "It walks", shots: [
            Shot(id: 10, title: "Duck walking", cameraDirection: "B-ROLL",
                 markdownContent: "// Clip: C0002_walk 0:10-0:22\n// The payoff"),
            Shot(id: 11, title: "Why it wobbles", cameraDirection: "TALKING HEAD",
                 markdownContent: "// Clip: C0001 0:00-0:18.5\nso the left leg wobbles"),
        ]),
    ])

    func testSilentClipsAreFiledUnderTheirShot() {
        let silent = Transcript(clipName: "C0002 walk", path: "/Clips/C0002 walk.mov", duration: 40, words: [])
        let talking = Transcript(clipName: "C0001", path: "/Clips/C0001.mov", duration: 60,
                                 words: (0..<30).map { word("w\($0)", Double($0)) })
        let filing = storyFiling(outline: outline, records: [silent, talking])
        XCTAssertEqual(filing, [silent.path: ClipAssignment(sceneID: 1, shotID: 10)])
    }

    func testTheRoughCutUsesThePartNamed() {
        let silent = Transcript(clipName: "C0002 walk", path: "/Clips/C0002 walk.mov", duration: 40, words: [])
        let cut = roughCut(outline: StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "It walks",
                                                                               shots: [outline.scenes[0].shots[0]])]),
                           plan: TrimPlan(marks: [:]), records: [silent],
                           assignments: [silent.path: ClipAssignment(sceneID: 1, shotID: 10)])
        XCTAssertEqual(cut.pieces.first?.kind, .filed)
        XCTAssertEqual(cut.pieces.first?.span, TimeSpan(start: 10, end: 22))
    }

    func testDraftsAreReadAndKeptScenesSent() throws {
        let json = """
        {"shape": "before-after", "unused": ["/Clips/C0003.mov"], "model_label": "Claude Sonnet 5.5",
         "cost_microdollars": 41000, "scenes": [
          {"title": "It walks", "beat": "After", "purpose": "Show it first", "selects": [
            {"key": "/Clips/C0002.mov", "name": "C0002", "start": 10, "end": 22, "title": "Duck walking",
             "words": "", "why": "The payoff"}]},
          {"title": "The wobble", "beat": "Before", "purpose": "", "selects": [
            {"key": "/Clips/C0001.mov", "name": "C0001", "start": 0, "end": 18.5, "title": "Why",
             "words": "so the left leg wobbles", "why": ""}]}]}
        """
        let draft = try JSONDecoder().decode(StoryDraft.self, from: Data(json.utf8))
        XCTAssertEqual(draft.shape, "before-after")
        XCTAssertEqual(draft.seconds, 30.5)
        XCTAssertTrue(draft.scenes[0].selects[0].isBRoll)
        XCTAssertFalse(draft.scenes[1].selects[0].isBRoll)
        XCTAssertEqual(draftSummary(draft, clipCount: 3), "2 scenes, 0:31, from 2 of 3 clips")

        var scenes = draft.scenes
        scenes[1].selects = []
        let sent = try JSONEncoder().encode(StoryApply(scenes: scenes, mode: .replace))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(object["mode"] as? String, "replace")
        let kept = try XCTUnwrap(object["scenes"] as? [[String: Any]])
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual((kept[0]["selects"] as? [[String: Any]])?.first?["name"] as? String, "C0002")
    }

    func testTheCallsForADraft() async throws {
        let stub = StubTransport()
        stub.responses["/api/footage/story-shapes"] = (200, #"{"shapes": [{"id": "question", "name": "Question and answer", "beats": ["Question"]}]}"#)
        stub.responses["/api/storyboards/7/footage/story/estimate"] = (200, #"{"connected": false}"#)
        stub.responses["/api/storyboards/7/footage/story"] = (200, #"{"shape": null, "scenes": [], "unused": []}"#)
        stub.responses["/api/storyboards/7/footage/story/apply"] = (200, #"{"scenes": 1, "shots": 1}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let shapes = try await client.storyShapes()
        XCTAssertEqual(shapes.first?.id, "question")
        let clip = StoryClip(key: "a", name: "A", seconds: 1, summary: "", transcript: "")
        let estimate = try await client.footageStoryEstimate(storyboardID: 7, clips: [clip], shape: "question")
        XCTAssertFalse(estimate.connected)
        let draft = try await client.footageStory(storyboardID: 7, clips: [clip], shape: nil)
        XCTAssertTrue(draft.scenes.isEmpty)
        try await client.applyStory(storyboardID: 7, StoryApply(scenes: [], mode: .append))
        let sent = try XCTUnwrap(stub.requests.first { $0.url?.path.hasSuffix("/footage/story/estimate") == true }?.httpBody)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(object["shape"] as? String, "question")
    }
}
