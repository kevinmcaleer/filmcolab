import XCTest
@testable import FilmColabKit

/// Silent B-roll by filming time (issue #616) and the summary for the Edit page (issue #615).
final class FootageNumbersTests: XCTestCase {
    private func outline(ticked: [Int: String] = [:]) -> StoryboardOutline {
        StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Hook", shots: [
                Shot(id: 11, title: "Hello", duration: 6,
                     markdownContent: "Today we build a robot arm.\n\nIt costs ten pounds in total.", filmedAt: ticked[11]),
                Shot(id: 12, title: "A note", cardType: "note"),
                Shot(id: 13, title: "Arm waves", duration: 4, filmedAt: ticked[13]),
            ]),
            StoryboardScene(id: 2, title: "Wiring", shots: [
                Shot(id: 21, title: "Pins", duration: 5, markdownContent: "The servo has three wires.", filmedAt: ticked[21]),
                Shot(id: 22, title: "Close up", duration: 3, filmedAt: ticked[22]),
            ]),
        ])
    }

    private func record(_ name: String, at recordedAt: Double?, duration: Double = 20, words: Int = 0) -> Transcript {
        let said = (0..<words).map { TranscriptWord(text: "word\($0)", start: Double($0), end: Double($0) + 0.5) }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: said, frameRate: 25,
                          width: 1920, height: 1080, recordedAt: recordedAt, silences: [])
    }

    private func clip(_ record: Transcript) -> ClipMatch {
        ClipMatch(path: record.path, clipName: record.clipName, duration: record.duration, recordedAt: record.recordedAt)
    }

    func testServerTimesAreReadWithOrWithoutAZone() throws {
        let noon = 1_797_768_000.0 // 2026-12-20 12:00:00 UTC
        XCTAssertEqual(try XCTUnwrap(serverSeconds("2026-12-20T12:00:00Z")), noon, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(serverSeconds("2026-12-20T12:00:00")), noon, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(serverSeconds("2026-12-20T12:00:00.250252")), noon + 0.25, accuracy: 0.01)
        XCTAssertEqual(try XCTUnwrap(serverSeconds("2026-12-20T13:00:00+01:00")), noon, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(serverSeconds("2026-12-20 12:00:00.5+00:00")), noon + 0.5, accuracy: 0.01)
        XCTAssertNil(serverSeconds(nil))
        XCTAssertNil(serverSeconds(""))
        XCTAssertNil(serverSeconds("yesterday"))
    }

    func testASilentClipIsOfferedToTheShotTickedJustAfterIt() {
        let noon = 1_797_768_000.0
        // "Arm waves" was ticked five minutes past noon, "Close up" at twenty past
        let outline = outline(ticked: [13: "2026-12-20T12:05:00", 22: "2026-12-20T12:20:00Z"])
        let first = record("First", at: noon)                      // ended 4m40s before the first tick
        let second = record("Second", at: noon + 120)              // also before the first tick
        let third = record("Third", at: noon + 600)                // after it, before the second
        let talk = record("Talk", at: noon + 60, words: 12)        // has speech: left to its words
        let late = record("Late", at: noon + 7200)                 // no tick after it
        let undated = record("Undated", at: nil)
        let records = [first, second, third, talk, late, undated]
        let sort = sortFootage(records.map(clip), outline: outline)
        XCTAssertEqual(sort.unsorted.count, 6)

        let found = suggestByFilmingTime(sort: sort, records: records, outline: outline)
        XCTAssertEqual(found["/Clips/First.mov"], TimeSuggestion(sceneID: 1, shotID: 13, reason: .tickedAfter(seconds: 280)))
        XCTAssertEqual(found["/Clips/Second.mov"]?.shotID, 13, "every clip since the tick before is that shot's")
        XCTAssertEqual(found["/Clips/Third.mov"], TimeSuggestion(sceneID: 2, shotID: 22, reason: .tickedAfter(seconds: 580)))
        XCTAssertEqual(found["/Clips/Third.mov"]?.assignment, ClipAssignment(sceneID: 2, shotID: 22))
        XCTAssertNil(found["/Clips/Talk.mov"])
        XCTAssertNil(found["/Clips/Late.mov"])
        XCTAssertNil(found["/Clips/Undated.mov"])

        // A tick long after the clip is not about it
        let narrow = suggestByFilmingTime(sort: sort, records: records, outline: outline, window: 200)
        XCTAssertNil(narrow["/Clips/First.mov"])
        XCTAssertEqual(narrow["/Clips/Second.mov"]?.shotID, 13)
    }

    func testWithNoTickItIsOfferedToTheSceneItWasFilmedBetween() {
        let outline = outline()
        let before = record("Before", at: 1000)
        let silent = record("Silent", at: 1100)
        let after = record("After", at: 1200)
        let other = record("Other", at: 1300)
        let edge = record("Edge", at: 1250)
        let records = [before, silent, after, other, edge]
        let filed = ["/Clips/Before.mov": ClipAssignment(sceneID: 1), "/Clips/After.mov": ClipAssignment(sceneID: 1),
                     "/Clips/Other.mov": ClipAssignment(sceneID: 2)]
        let sort = sortFootage(records.map(clip), outline: outline, assignments: filed)
        let found = suggestByFilmingTime(sort: sort, records: records, outline: outline)
        XCTAssertEqual(found, ["/Clips/Silent.mov": TimeSuggestion(sceneID: 1, reason: .betweenTakes)],
                       "a clip between two scenes is not guessed")
    }

    func testTheSummaryIsNumbersForEveryShot() throws {
        let outline = outline()
        let records = [record("A", at: 1000, duration: 60), record("B", at: 2000, duration: 30),
                       record("C", at: 3000, duration: 10)]
        let sort = sortFootage(records.map(clip), outline: outline,
                               assignments: ["/Clips/B.mov": ClipAssignment(sceneID: 2, shotID: 22)])
        let plan = TrimPlan(marks: [
            "/Clips/A.mov": [
                TrimMark(kind: .falseStart, span: TimeSpan(start: 0, end: 1), shotID: 11, lineIndex: 0),
                TrimMark(kind: .repeated, span: TimeSpan(start: 2, end: 5), shotID: 11, lineIndex: 0),
                TrimMark(kind: .keeper, span: TimeSpan(start: 6, end: 9.5), shotID: 11, lineIndex: 0, score: 1),
                TrimMark(kind: .silence, span: TimeSpan(start: 10, end: 14)),
                TrimMark(kind: .keeper, span: TimeSpan(start: 20, end: 22), shotID: 21, lineIndex: 0, score: 1),
                // The same moment on another camera is not a second take
                TrimMark(kind: .keeper, span: TimeSpan(start: 20, end: 22), shotID: 21, lineIndex: 0, score: 1,
                         fromAngle: "/Clips/Z.mov"),
            ],
        ])
        let summary = footageSummary(sort: sort, plan: plan, outline: outline)
        XCTAssertEqual(summary.clipCount, 3)
        XCTAssertEqual(summary.unsortedCount, 2)
        XCTAssertEqual(summary.filmedSeconds, 100)
        XCTAssertEqual(summary.keeperSeconds, 5.5)
        XCTAssertEqual(summary.shots.map(\.cardID), [11, 13, 21, 22], "a note card takes no footage")
        XCTAssertEqual(summary.shots.map(\.coverage), [.partly, .notFound, .covered, .covered])
        XCTAssertEqual(summary.shots.map(\.takes), [3, 0, 1, 0])
        XCTAssertEqual(summary.shots.map(\.keeperSeconds), [3.5, 0, 2, 0])

        let empty = footageSummary(sort: sortFootage([], outline: outline), plan: nil, outline: outline)
        XCTAssertEqual(empty.shots.map(\.coverage), [.notFound, .notFound, .notFound, .notFound])

        // Only numbers go to the server, under the names it reads
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(summary)) as? [String: Any])
        XCTAssertEqual(Set(sent.keys), ["clip_count", "unsorted_count", "filmed_seconds", "keeper_seconds", "shots"])
        let shot = try XCTUnwrap((sent["shots"] as? [[String: Any]])?.first)
        XCTAssertEqual(Set(shot.keys), ["card_id", "coverage", "takes", "keeper_seconds"])
        XCTAssertEqual(shot["coverage"] as? String, "partly")
        XCTAssertEqual((sent["shots"] as? [[String: Any]])?[1]["coverage"] as? String, "not_found")
    }

    func testTheClientSendsTheSummary() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/summary"] = (200, #"{"has_summary":true}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let summary = FootageSummary(clipCount: 2, unsortedCount: 1, filmedSeconds: 30, keeperSeconds: 4,
                                     shots: [ShotFootage(cardID: 11, coverage: .covered, takes: 2, keeperSeconds: 4)])
        try await client.sendFootageSummary(storyboardID: 7, summary: summary)
        let request = try XCTUnwrap(stub.requests.last)
        XCTAssertEqual(request.httpMethod, "PUT")
        XCTAssertEqual(try JSONDecoder().decode(FootageSummary.self, from: XCTUnwrap(request.httpBody)), summary)

        let shot = try JSONDecoder().decode(Shot.self, from: Data(#"{"id":2,"title":"Wide","position":0,"filmed_at":"2026-12-20T12:00:00"}"#.utf8))
        XCTAssertEqual(shot.filmedAt, "2026-12-20T12:00:00")
    }
}
