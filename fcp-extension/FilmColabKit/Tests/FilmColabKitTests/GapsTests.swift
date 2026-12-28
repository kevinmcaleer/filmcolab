import XCTest
@testable import FilmColabKit

/// Gaps in the footage turned into pickup shots (issue #705).
final class GapsTests: XCTestCase {
    private let solder = Shot(id: 20, title: "Talking head", markdownContent: "Then I solder the board.")
    private let testing = Shot(id: 21, title: "Testing")
    private var outline: StoryboardOutline {
        StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Intro", shots: [Shot(id: 10, title: "Hello")]),
            StoryboardScene(id: 2, title: "Build", shots: [solder, testing]),
        ])
    }

    func testShotsCarryTheirClipsNames() {
        let a = ClipMatch(path: "/Clips/A.mov", clipName: "A", duration: 10)
        let b = ClipMatch(path: "/Clips/B.mov", clipName: "B", duration: 10)
        let scene = SceneFootage(scene: outline.scenes[1], clips: [
            SceneClip(clip: a, shots: [solder, testing], takeCount: 2, byHand: false),
            SceneClip(clip: b, shots: [solder], takeCount: 1, byHand: false),
            SceneClip(clip: b, shots: [solder], takeCount: 1, byHand: false),
        ], missingShots: [], allCovered: true, hasLines: true)
        let sort = FootageSort(scenes: [scene], unsorted: [], clipCount: 2, filmedSeconds: 20)
        XCTAssertEqual(shotClips(of: sort), [ShotClips(cardID: 20, clips: ["A", "B"]), ShotClips(cardID: 21, clips: ["A"])])
    }

    func testGapsReadAndSendBack() throws {
        let json = """
        {"gaps": [{"kind": "not_shown", "scene_id": 2, "after_shot_id": 20, "title": "Soldering close-up",
                   "direction": "CLOSE UP", "why": "Never shown"},
                  {"kind": "story", "scene_id": 1, "after_shot_id": null, "title": "Duck walking",
                   "direction": "B-ROLL", "why": "No hook"}],
         "model_label": "Claude Sonnet 5.5", "cost_microdollars": 20000}
        """
        let reply = try JSONDecoder().decode(GapsReply.self, from: Data(json.utf8))
        XCTAssertEqual(reply.gaps.count, 2)
        XCTAssertEqual(reply.gaps[0].kindLabel, "Said, not shown")
        XCTAssertEqual(reply.gaps[1].afterShotID, nil)
        XCTAssertNotEqual(reply.gaps[0].id, reply.gaps[1].id)
        XCTAssertEqual(gapPlace(reply.gaps[0], in: outline), "After 2.1 Talking head")
        XCTAssertEqual(gapPlace(reply.gaps[1], in: outline), "Opens 1 Intro")
        let elsewhere = FootageGap(kind: "odd", sceneID: 9, afterShotID: nil, title: "x", direction: "", why: "")
        XCTAssertEqual(gapPlace(elsewhere, in: outline), "")
        XCTAssertEqual(elsewhere.kindLabel, "Gap")
        let sent = try JSONEncoder().encode(reply.gaps[0])
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(object["scene_id"] as? Int, 2)
        XCTAssertEqual(object["after_shot_id"] as? Int, 20)
    }

    func testTheCalls() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/gaps/estimate"] = (200, #"{"connected": true, "estimate_microdollars": 9000, "model_label": "Claude Sonnet 5.5"}"#)
        stub.responses["/api/storyboards/7/footage/gaps"] = (200, #"{"gaps": []}"#)
        stub.responses["/api/storyboards/7/footage/gaps/pickups"] = (200, #"{"added": []}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let clip = StoryClip(key: "a", name: "A", seconds: 1, summary: "", transcript: "")
        let shots = [ShotClips(cardID: 20, clips: ["A"])]
        let estimate = try await client.footageGapsEstimate(storyboardID: 7, clips: [clip], shots: shots)
        XCTAssertEqual(estimate.estimateMicrodollars, 9000)
        let reply = try await client.footageGaps(storyboardID: 7, clips: [clip], shots: shots)
        XCTAssertTrue(reply.gaps.isEmpty)
        try await client.addPickups(storyboardID: 7, gaps: [FootageGap(kind: "story", sceneID: 1, afterShotID: nil,
                                                                      title: "Hook", direction: "B-ROLL", why: "")])
        let sent = try XCTUnwrap(stub.requests.first { $0.url?.path.hasSuffix("/footage/gaps") == true }?.httpBody)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual((object["shots"] as? [[String: Any]])?.first?["card_id"] as? Int, 20)
    }
}
