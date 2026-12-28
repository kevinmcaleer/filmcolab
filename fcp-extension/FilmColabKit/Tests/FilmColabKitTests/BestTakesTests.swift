import XCTest
@testable import FilmColabKit

/// The best take by delivery (issue #679).
final class BestTakesTests: XCTestCase {
    private func words(_ text: String, from start: Double, gapAfter: Int? = nil, gap: Double = 0) -> [TranscriptWord] {
        var at = start
        var out: [TranscriptWord] = []
        for (index, word) in text.split(separator: " ").enumerated() {
            out.append(TranscriptWord(text: String(word), start: at, end: at + 0.3))
            at += 0.4
            if index == gapAfter { at += gap }
        }
        return out
    }

    private func mark(_ kind: TrimKind, _ start: Double, _ end: Double, shot: Int = 11, line: Int = 0) -> TrimMark {
        TrimMark(kind: kind, span: TimeSpan(start: start, end: end), shotID: shot, lineIndex: line,
                 line: "So the left leg wobbles.", score: kind == .keeper ? 1 : nil)
    }

    private var records: [Transcript] {
        let first = words("so the um left leg wobbles", from: 1, gapAfter: 2, gap: 1.2)
        let second = words("so the left leg wobbles", from: 2)
        return [
            Transcript(clipName: "C0001", path: "/Clips/C0001.mov", duration: 30, words: first, recordedAt: 100),
            Transcript(clipName: "C0002", path: "/Clips/C0002.mov", duration: 30, words: second, recordedAt: 200),
        ]
    }

    private var plan: TrimPlan {
        TrimPlan(marks: [
            "/Clips/C0001.mov": [mark(.repeated, 1, 4.5), mark(.keeper, 10, 12, shot: 12)],
            "/Clips/C0002.mov": [mark(.keeper, 2, 4)],
        ])
    }

    func testPausesAreWrittenIn() {
        let heard = heardWords(records[0].words, in: TimeSpan(start: 0, end: 10))
        XCTAssertEqual(heard, "so the um (pause 1.3s) left leg wobbles")
        XCTAssertEqual(heardWords(records[1].words, in: TimeSpan(start: 2, end: 2.9)), "so the")
    }

    func testOnlyLinesSaidMoreThanOnceAreCompared() throws {
        let lines = linesToCompare(plan: plan, records: records)
        XCTAssertEqual(lines.count, 1, "shot 12's line was said once")
        let line = try XCTUnwrap(lines.first)
        XCTAssertEqual(line.key, "11:0")
        XCTAssertEqual(line.takes.map(\.clip), ["C0001", "C0002"], "in the order filmed")
        XCTAssertEqual(line.keeperIndex, 1)
        XCTAssertEqual(line.takes[0].seconds, 3.5)
        XCTAssertEqual(line.takes[1].rate, 2.5, "5 words in 2 seconds")
        let sent = try JSONEncoder().encode(line)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(Set(object.keys), ["line", "takes"], "paths and marks stay on the Mac")
        XCTAssertTrue(linesToCompare(plan: plan, records: records, limit: 0).isEmpty)
    }

    func testPicksAreMatchedBack() throws {
        let lines = linesToCompare(plan: plan, records: records)
        let found = suggestions(from: [TakePick(line: 0, take: 0, why: "Livelier"), TakePick(line: 3, take: 0, why: ""),
                                       TakePick(line: 0, take: 9, why: "")], lines: lines)
        XCTAssertEqual(found.count, 1)
        XCTAssertEqual(found[0].path, "/Clips/C0001.mov")
        XCTAssertEqual(found[0].mark.span, TimeSpan(start: 1, end: 4.5))
        XCTAssertFalse(found[0].agrees)
        XCTAssertEqual(found[0].current, 1)
        let same = suggestions(from: [TakePick(line: 0, take: 1, why: "")], lines: lines)
        XCTAssertTrue(same[0].agrees)
    }

    func testTheCall() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/best-takes"] = (200, #"{"picks": [{"line": 0, "take": 0, "why": "Livelier"}], "model_label": "Claude Haiku 5.5", "cost_microdollars": 300}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let reply = try await client.bestTakes(storyboardID: 7, lines: linesToCompare(plan: plan, records: records))
        XCTAssertEqual(reply.picks, [TakePick(line: 0, take: 0, why: "Livelier")])
    }
}
