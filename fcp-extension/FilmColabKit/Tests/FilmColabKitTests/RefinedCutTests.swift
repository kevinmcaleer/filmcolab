import XCTest
@testable import FilmColabKit

/// The refined cut (issue #707).
final class RefinedCutTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook", shots: [
            Shot(id: 11, title: "Hello", duration: 4, markdownContent: "So the left leg wobbles."),
        ], beats: ["Hook"]),
        StoryboardScene(id: 2, title: "Fix", shots: [
            Shot(id: 21, title: "Glue", duration: 3, markdownContent: "Glue it and wait."),
        ]),
    ])

    private func word(_ text: String, _ start: Double, _ end: Double) -> TranscriptWord {
        TranscriptWord(text: text, start: start, end: end)
    }

    /// Talking from 1 s: a 1.5 s pause, an "um", and a second and a half of dead air at the end.
    private var records: [Transcript] {
        [
            Transcript(clipName: "A", path: "/A.mov", duration: 20, words: [
                word("So", 1.0, 1.2), word("the", 1.3, 1.5), word("um", 1.6, 1.9), word("left", 2.0, 2.3),
                word("leg", 3.8, 4.0), word("wobbles.", 4.1, 4.6),
            ], frameRate: 25, width: 1920, height: 1080),
            Transcript(clipName: "B", path: "/B.mov", duration: 20, words: [
                word("Glue", 0.0, 0.3), word("it", 0.4, 0.5), word("and", 0.6, 0.8), word("wait.", 0.9, 1.3),
            ], frameRate: 25, width: 1920, height: 1080),
            Transcript(clipName: "R", path: "/R.mov", duration: 20, words: [], frameRate: 25, width: 1920, height: 1080),
        ]
    }

    private var plan: TrimPlan {
        TrimPlan(marks: [
            "/A.mov": [TrimMark(kind: .keeper, span: TimeSpan(start: 1, end: 4.6), shotID: 11, lineIndex: 0,
                                line: "So the left leg wobbles.")],
            "/B.mov": [TrimMark(kind: .keeper, span: TimeSpan(start: 0, end: 1.3), shotID: 21, lineIndex: 0,
                                line: "Glue it and wait.")],
        ])
    }

    private var timeline: DroppedTimeline {
        DroppedTimeline(name: "Rough", seconds: 8, pieces: [
            TimelinePiece(offset: 0, duration: 6, path: "/A.mov", source: TimeSpan(start: 0, end: 6)),
            TimelinePiece(offset: 6, duration: 2, path: "/B.mov", source: TimeSpan(start: 0, end: 2)),
        ], connected: [
            ConnectedPiece(piece: TimelinePiece(offset: 3, duration: 2, path: "/R.mov", source: TimeSpan(start: 5, end: 7)),
                           lane: 1),
        ])
    }

    func testEachChangeSaysWhy() {
        let changes = refineChanges(timeline, records: records, plan: plan)
        XCTAssertEqual(changes.map(\.kind), [.head, .filler, .pause, .tail, .tail])
        XCTAssertEqual(changes[0].span, TimeSpan(start: 0, end: 0.75))
        XCTAssertEqual(changes[1].reason, "\u{201C}um\u{201D}")
        XCTAssertEqual(changes[2].span.start, 2.5, accuracy: 0.001)
        XCTAssertEqual(changes[2].span.end, 3.6, accuracy: 0.001)
        XCTAssertTrue(changes[2].reason.hasPrefix("Pause of 1.5 s"))
        XCTAssertEqual(changes[3].span, TimeSpan(start: 4.85, end: 6))
        XCTAssertEqual(changes[4].piece, 1)
        XCTAssertEqual(Set(changes.map(\.id)).count, changes.count)
    }

    func testFalseStartsStillInTheCutAreFound() {
        var marks = plan.marks
        marks["/A.mov"]?.append(TrimMark(kind: .falseStart, span: TimeSpan(start: 0.1, end: 0.6), line: "So the"))
        let changes = refineChanges(timeline, records: records, plan: TrimPlan(marks: marks))
        XCTAssertTrue(changes.contains { $0.kind == .falseStart && $0.reason == "\u{201C}So the\u{201D}" })
    }

    func testClipsWithNothingSaidAreLeftAlone() {
        let silent = DroppedTimeline(name: nil, seconds: 5, pieces: [
            TimelinePiece(offset: 0, duration: 5, path: "/R.mov", source: TimeSpan(start: 0, end: 5)),
        ])
        XCTAssertTrue(refineChanges(silent, records: records, plan: plan).isEmpty)
    }

    func testKeptPartsSkipCuts() {
        let parts = keptParts(of: TimeSpan(start: 0, end: 10),
                              cutting: [TimeSpan(start: 2, end: 3), TimeSpan(start: 2.5, end: 4), TimeSpan(start: 9.95, end: 12)])
        XCTAssertEqual(parts, [TimeSpan(start: 0, end: 2), TimeSpan(start: 4, end: 9.95)])
    }

    func testTheRefinedCutMovesConnectedClipsAndMarksChapters() throws {
        let changes = refineChanges(timeline, records: records, plan: plan)
        let cut = refinedCut(timeline, changes: changes, using: Set(changes.map(\.id)), outline: outline, plan: plan)
        // A: 0.75-1.6, 1.9-2.5, 3.6-4.85; B: 0-1.55
        XCTAssertEqual(cut.pieces.count, 4)
        XCTAssertEqual(cut.seconds, 0.85 + 0.6 + 1.25 + 1.55, accuracy: 0.001)
        XCTAssertEqual(cut.wasSeconds, 8)
        XCTAssertEqual(cut.pieces.map(\.sceneID), [1, 1, 1, 2])
        // The B-roll sat from 3 to 5: the part over the cut pause goes, the rest follows the words
        XCTAssertEqual(cut.connected.count, 1)
        let link = try XCTUnwrap(cut.connected.first)
        XCTAssertEqual(link.at, 1.45, accuracy: 0.001)
        XCTAssertEqual(link.source.start, 5.6, accuracy: 0.001)
        XCTAssertEqual(link.source.end, 6.85, accuracy: 0.001)
        XCTAssertEqual(cut.chapters.map(\.title), ["1 Hook", "2 Fix"])
        XCTAssertEqual(cut.chapters[1].at, 2.7, accuracy: 0.001)
        XCTAssertEqual(cut.chapters[0].beats, ["Hook"])
        XCTAssertEqual(refinedSummary(cut, targetSeconds: 3), "Takes 0:04 out: 0:04 from 0:08, 0:01 over the 0:03 target.")
        let lengths = refinedSceneLengths(cut, outline: outline)
        XCTAssertEqual(lengths.map(\.planned), [4, 3])
    }

    func testChangesTurnedOffStay() {
        let changes = refineChanges(timeline, records: records, plan: plan)
        let cut = refinedCut(timeline, changes: changes, using: [], outline: outline, plan: plan)
        XCTAssertEqual(cut.pieces.count, 2)
        XCTAssertEqual(cut.seconds, 8, accuracy: 0.001)
        XCTAssertEqual(cut.connected.first?.at ?? -1, 3, accuracy: 0.001)
        XCTAssertEqual(refinedSummary(cut, targetSeconds: nil), "Nothing taken out: 0:08.")
    }

    func testTheProjectForFinalCut() throws {
        let changes = refineChanges(timeline, records: records, plan: plan)
        let cut = refinedCut(timeline, changes: changes, using: Set(changes.map(\.id)), outline: outline, plan: plan)
        let xml = refinedCutFCPXML(cut, name: "Duck refined cut", eventName: "Duck footage", records: records)
        XCTAssertTrue(xml.contains("<project name=\"Duck refined cut\">"))
        XCTAssertEqual(xml.components(separatedBy: "lane=\"1\"").count - 1, 1)
        XCTAssertEqual(xml.components(separatedBy: "<chapter-marker").count - 1, 2)
        XCTAssertTrue(xml.contains("value=\"Beat: Hook\""))
        let back = try XCTUnwrap(droppedTimeline(fromFCPXML: xml))
        XCTAssertEqual(back.pieces.count, 4)
        XCTAssertEqual(back.connected.count, 1)
        XCTAssertEqual(back.connected[0].piece.offset, 1.44, accuracy: 0.05)
        XCTAssertEqual(back.connected[0].piece.path, "/R.mov")
    }

    func testConnectedClipsAreReadFromADroppedProject() throws {
        let xml = """
        <fcpxml version="1.11"><resources>
        <asset id="r2" name="A" start="3600s" duration="60s" src="file:///Clips/A.mov"/>
        <asset id="r3" name="B" start="0s" duration="60s" src="file:///Clips/B.mov"/>
        </resources><library><event name="E"><project name="P">
        <sequence duration="10s" tcStart="0s"><spine>
        <asset-clip ref="r2" offset="2s" start="3602s" duration="4s">
        <asset-clip ref="r3" lane="1" offset="3603s" start="10s" duration="2s"/>
        <asset-clip ref="r3" lane="-1" offset="3602s" start="0s" duration="4s"/>
        <title ref="r9" lane="2" offset="3602s" duration="1s"/>
        </asset-clip></spine></sequence></project></event></library></fcpxml>
        """
        let timeline = try XCTUnwrap(droppedTimeline(fromFCPXML: xml))
        XCTAssertEqual(timeline.pieces.count, 1)
        XCTAssertEqual(timeline.connected.map(\.lane), [-1, 1])
        XCTAssertEqual(timeline.connected[1].piece, TimelinePiece(offset: 3, duration: 2, path: "/Clips/B.mov",
                                                                  source: TimeSpan(start: 10, end: 12)))
    }
}
