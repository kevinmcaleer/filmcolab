import XCTest
@testable import FilmColabKit

final class TimelineCheckTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook", shots: [
            Shot(id: 11, title: "Hello", duration: 6,
                 markdownContent: "Today we build a robot arm.\n\nIt costs ten pounds in total."),
        ]),
        StoryboardScene(id: 2, title: "Wiring", shots: [
            Shot(id: 21, title: "Pins", duration: 5, markdownContent: "The servo has three wires."),
            Shot(id: 22, title: "Close up", duration: 3),
        ]),
    ])

    private let project = """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE fcpxml>
    <fcpxml version="1.11">
        <resources>
            <format id="r1" frameDuration="100/2500s" width="1920" height="1080"/>
            <asset id="r2" name="A" start="3600s" duration="60s" hasVideo="1" format="r1">
                <media-rep kind="original-media" src="file:///Clips/A%20one.mov"/>
            </asset>
            <asset id="r3" name="B" start="0s" duration="60s" src="file:///Clips/B.mov"/>
            <media id="r4" name="Multi">
                <multicam format="r1" tcStart="0s">
                    <mc-angle name="Main" angleID="m">
                        <gap name="Gap" offset="0s" start="0s" duration="3s"/>
                        <asset-clip ref="r3" offset="3s" start="0s" duration="60s"/>
                    </mc-angle>
                    <mc-angle name="Phone" angleID="p">
                        <asset-clip ref="r2" offset="0s" start="3600s" duration="60s"/>
                    </mc-angle>
                </multicam>
            </media>
        </resources>
        <library>
            <event name="Shoot">
                <project name="My &amp; cut">
                    <sequence format="r1" duration="30s" tcStart="3600s" tcFormat="NDF">
                        <spine>
                            <asset-clip ref="r2" offset="3600s" name="A" start="90050/25s" duration="4s">
                                <asset-clip ref="r3" lane="1" offset="3603s" start="10s" duration="2s"/>
                                <marker start="3603s" duration="1/25s" value="Note"/>
                            </asset-clip>
                            <gap name="Gap" offset="3604s" start="0s" duration="1s">
                                <title ref="r9" lane="1" offset="0s" duration="1s"/>
                            </gap>
                            <clip name="B" offset="3605s" start="5s" duration="6s">
                                <video ref="r3" offset="0s" start="0s" duration="60s"/>
                            </clip>
                            <mc-clip ref="r4" name="Multi" offset="3611s" start="13s" duration="5s">
                                <mc-source angleID="p" srcEnable="audio"/>
                                <mc-source angleID="m" srcEnable="video"/>
                            </mc-clip>
                        </spine>
                    </sequence>
                </project>
            </event>
        </library>
    </fcpxml>
    """

    func testAProjectIsReadAsTheMediaItsStorylineUses() throws {
        let timeline = try XCTUnwrap(droppedTimeline(fromFCPXML: project))
        XCTAssertEqual(timeline.name, "My & cut")
        XCTAssertEqual(timeline.seconds, 30, accuracy: 0.001)
        XCTAssertEqual(timeline.pieces.count, 3, "connected clips, titles and gaps are left out")
        // The first clip plays from two seconds after its file's own timecode start
        XCTAssertEqual(timeline.pieces[0], TimelinePiece(offset: 0, duration: 4, path: "/Clips/A one.mov",
                                                         source: TimeSpan(start: 2, end: 6)))
        // A clip that wraps its video
        XCTAssertEqual(timeline.pieces[1], TimelinePiece(offset: 5, duration: 6, path: "/Clips/B.mov",
                                                         source: TimeSpan(start: 5, end: 11)))
        // A multicam clip is traced through the angle that is seen, which starts three seconds in
        XCTAssertEqual(timeline.pieces[2], TimelinePiece(offset: 11, duration: 5, path: "/Clips/B.mov",
                                                         source: TimeSpan(start: 10, end: 15)))
    }

    func testAnEventWithNoProjectIsNotATimeline() {
        let event = """
        <fcpxml version="1.11"><resources><asset id="r2" start="0s" duration="5s" src="file:///Clips/A.mov"/></resources>
        <event name="Shoot"><asset-clip ref="r2" name="A" duration="5s"/></event></fcpxml>
        """
        XCTAssertNil(droppedTimeline(fromFCPXML: event))
        XCTAssertNil(droppedTimeline(fromFCPXML: "not xml at all"))
        XCTAssertEqual(droppedEvent(fromFCPXML: project).clips.count, 2, "its media still joins the footage")
    }

    func testTheCutIsCheckedAgainstTheStory() {
        let plan = TrimPlan(marks: [
            "/Clips/A.mov": [
                TrimMark(kind: .keeper, span: TimeSpan(start: 2.5, end: 5.5), shotID: 11, lineIndex: 0, line: "Today we build a robot arm.", score: 1),
                TrimMark(kind: .silence, span: TimeSpan(start: 5.6, end: 9)),
            ],
            "/Clips/B.mov": [
                TrimMark(kind: .slate, span: TimeSpan(start: 0, end: 2), line: "Scene 1, take 2"),
                TrimMark(kind: .repeated, span: TimeSpan(start: 5, end: 8), shotID: 11, lineIndex: 0, line: "Today we build a robot arm."),
                TrimMark(kind: .keeper, span: TimeSpan(start: 8.5, end: 10.5), shotID: 21, lineIndex: 0, line: "The servo has three wires.", score: 1),
                TrimMark(kind: .falseStart, span: TimeSpan(start: 12, end: 14), shotID: 21, lineIndex: 0, line: "The servo has three wires."),
            ],
        ])
        let timeline = DroppedTimeline(name: "My cut", seconds: 27, pieces: [
            TimelinePiece(offset: 0, duration: 4, path: "/Clips/A.mov", source: TimeSpan(start: 2, end: 6)),
            TimelinePiece(offset: 5, duration: 6, path: "/Clips/B.mov", source: TimeSpan(start: 5, end: 11)),
            TimelinePiece(offset: 11, duration: 5, path: "/Clips/B.mov", source: TimeSpan(start: 10, end: 15)),
            TimelinePiece(offset: 16, duration: 3, path: "/Clips/C.mov", source: TimeSpan(start: 0, end: 3)),
            TimelinePiece(offset: 19, duration: 2, path: "/Clips/D.mov", source: TimeSpan(start: 0, end: 2)),
            TimelinePiece(offset: 21, duration: 4, path: "/Clips/A.mov", source: TimeSpan(start: 5, end: 9)),
            TimelinePiece(offset: 25, duration: 2, path: "/Clips/B.mov", source: TimeSpan(start: 0, end: 2)),
        ])
        let check = checkTimeline(timeline, outline: outline, plan: plan,
                                  assignments: ["/Clips/C.mov": ClipAssignment(sceneID: 2, shotID: 22),
                                                "/Clips/Gone.mov": ClipAssignment(sceneID: 9)],
                                  targetSeconds: 60)
        XCTAssertEqual(check.name, "My cut")
        XCTAssertEqual(check.seconds, 27)
        XCTAssertEqual(check.targetSeconds, 60)
        XCTAssertEqual(check.pieceCount, 7)
        XCTAssertEqual(check.tracedCount, 5)
        XCTAssertEqual(check.unknownSeconds, 4, accuracy: 0.001, "the unfiled clip and the slate on its own")

        // Where each shot first appears: by its first take, or by a clip filed under it
        XCTAssertEqual(check.shotStarts, [11: 0.5, 21: 8.5, 22: 16])

        // The first line is in twice, the second not at all
        XCTAssertEqual(check.repeatedLines.map(\.text), ["Today we build a robot arm."])
        XCTAssertEqual(check.repeatedLines.first?.times, [0.5, 5])
        XCTAssertEqual(check.missingLines.map(\.text), ["It costs ten pounds in total."])
        XCTAssertEqual(check.missingLines.first?.shotID, 11)

        XCTAssertEqual(check.scenes.map(\.title), ["1 Hook", "2 Wiring"])
        XCTAssertEqual(check.scenes.map(\.seconds), [14, 8])
        XCTAssertEqual(check.scenes.map(\.planned), [6, 8])

        XCTAssertEqual(check.leftovers.map(\.kind), [.repeated, .falseStart, .silence, .slate])
        for (at, expected) in zip(check.leftovers.map(\.at), [5, 13, 21.6, 25]) {
            XCTAssertEqual(at, expected, accuracy: 0.001)
        }
        XCTAssertEqual(check.leftovers[2].seconds, 3.4, accuracy: 0.001)
        XCTAssertEqual(Set(check.leftovers.map(\.id)).count, 4)
    }

    func testAShortSilenceAndAHalfHeardLineAreLeftAlone() {
        let plan = TrimPlan(marks: ["/Clips/A.mov": [
            TrimMark(kind: .keeper, span: TimeSpan(start: 0, end: 10), shotID: 11, lineIndex: 0, line: "Today", score: 1),
            TrimMark(kind: .silence, span: TimeSpan(start: 10, end: 11.5)),
        ]])
        let timeline = DroppedTimeline(name: nil, seconds: 6, pieces: [
            TimelinePiece(offset: 0, duration: 6, path: "/Clips/A.mov", source: TimeSpan(start: 6, end: 12)),
        ])
        let check = checkTimeline(timeline, outline: outline, plan: plan)
        XCTAssertTrue(check.leftovers.isEmpty)
        XCTAssertTrue(check.shotStarts.isEmpty, "less than half of the take is in the cut")
        XCTAssertEqual(check.missingLines.count, 3)
        XCTAssertEqual(check.tracedCount, 1, "the clip is still known to be the hook's")
        XCTAssertEqual(check.scenes.first?.seconds, 6)
    }

    func testStartsTappedByHandAreKept() {
        let found = [11: 0.504, 21: 8.5, 22: 16.0, 23: 20.0]
        // 11 has none yet; 21 was sent by the panel and has moved; 22 was tapped by hand;
        // 23 was sent by the panel and then moved by hand
        let existing = [21: 7.0, 22: 15.0, 23: 19.0]
        let sent = [21: 7.0, 23: 18.0]
        XCTAssertEqual(startsToPin(found: found, existing: existing, sent: sent), [11: 0.5, 21: 8.5])
        XCTAssertEqual(startsToPin(found: [21: 7.01], existing: existing, sent: sent), [:], "already there")

        var library = FootageLibrary()
        XCTAssertEqual(library.sentStarts(for: "My cut"), [:])
        library.keep(sentStarts: [11: 0.5], for: "My cut")
        library.keep(sentStarts: [21: 8.5], for: "My cut")
        library.keep(sentStarts: [:], for: "Other")
        XCTAssertEqual(library.sentStarts(for: "My cut"), [11: 0.5, 21: 8.5])
        XCTAssertEqual(library.sentStarts(for: "Other"), [:])
        let saved = try? JSONEncoder().encode(library)
        XCTAssertEqual(saved.flatMap { try? JSONDecoder().decode(FootageLibrary.self, from: $0) }, library)
    }

    func testTheClientReadsAndPinsShotStarts() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/sequence-starts"] =
            (200, #"{"sequence_name":"My cut","starts":[{"card_id":11,"start_seconds":0.5},{"card_id":21,"start_seconds":8}]}"#)
        stub.responses["/api/storyboards/7/sequence-starts/21"] = (200, #"{"sequence_name":"My cut","starts":[]}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let starts = try await client.sequenceStarts(storyboardID: 7, sequence: "My cut")
        XCTAssertEqual(starts, [11: 0.5, 21: 8])
        XCTAssertEqual(stub.requests.first?.url?.query, "sequence=My%20cut")
        try await client.pinSequenceStart(storyboardID: 7, cardID: 21, sequence: "My cut", seconds: 8.5)
        let sentRequest = try XCTUnwrap(stub.requests.last)
        XCTAssertEqual(sentRequest.httpMethod, "PUT")
        let body = try XCTUnwrap(sentRequest.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any])
        XCTAssertEqual(body["sequence_name"] as? String, "My cut")
        XCTAssertEqual(body["start_seconds"] as? Double, 8.5)

        let board = try JSONDecoder().decode(StoryboardSummary.self,
                                             from: Data(#"{"id":1,"title":"One","target_seconds":300}"#.utf8))
        XCTAssertEqual(board.targetSeconds, 300)
    }
}
