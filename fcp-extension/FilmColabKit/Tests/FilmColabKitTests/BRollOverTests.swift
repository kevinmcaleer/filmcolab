import XCTest
@testable import FilmColabKit

/// B-roll over the line it shows, in a story-order rough cut (issue #706).
final class BRollOverTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "The wobble", shots: [
            Shot(id: 11, title: "Why it wobbles", cameraDirection: "TALKING HEAD",
                 markdownContent: "// Clip: C0001 0:02-0:10\nso the left leg wobbles"),
            Shot(id: 12, title: "Leg close-up", cameraDirection: "B-ROLL",
                 markdownContent: "// Clip: Leg 0:05-0:09"),
            Shot(id: 13, title: "Another angle", cameraDirection: "b roll",
                 markdownContent: "// Clip: Wide 0:00-0:03"),
        ]),
        StoryboardScene(id: 2, title: "It walks", shots: [
            Shot(id: 21, title: "Walking", cameraDirection: "B-ROLL", markdownContent: "// Clip: Walk 0:10-0:22"),
        ]),
    ])

    private func record(_ name: String, duration: Double = 60) -> Transcript {
        Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: [], frameRate: 25,
                   width: 1920, height: 1080, silences: [])
    }

    private var plan: TrimPlan {
        TrimPlan(marks: ["/Clips/C0001.mov": [
            TrimMark(kind: .keeper, span: TimeSpan(start: 2, end: 10), shotID: 11, lineIndex: 0, line: "so", score: 1),
        ]])
    }

    private var assignments: [String: ClipAssignment] {
        ["/Clips/Leg.mov": ClipAssignment(sceneID: 1, shotID: 12),
         "/Clips/Wide.mov": ClipAssignment(sceneID: 1, shotID: 13),
         "/Clips/Walk.mov": ClipAssignment(sceneID: 2, shotID: 21)]
    }

    private var records: [Transcript] { [record("C0001"), record("Leg"), record("Wide"), record("Walk")] }

    func testBRollAfterALineRidesAboveIt() {
        let cut = roughCut(outline: outline, plan: plan, records: records, assignments: assignments)
        XCTAssertEqual(cut.pieces.map(\.kind), [.take, .filed, .filed])
        XCTAssertEqual(cut.pieces[0].overlay, RoughCutOverlay(path: "/Clips/Leg.mov", seconds: 4, start: 5, at: 4),
                       "the leg shot ends with the line")
        XCTAssertEqual(cut.pieces[1].path, "/Clips/Wide.mov", "a second B-roll stays in the cut")
        XCTAssertEqual(cut.pieces[2].path, "/Clips/Walk.mov", "a new scene's B-roll opens it")
        XCTAssertEqual(cut.pieces[2].span, TimeSpan(start: 10, end: 22))
        XCTAssertEqual(cut.seconds, 8 + 3 + 12, accuracy: 0.001)
    }

    func testItCanBeTurnedOff() {
        let cut = roughCut(outline: outline, plan: plan, records: records, assignments: assignments, bRollOver: false)
        XCTAssertEqual(cut.pieces.map(\.kind), [.take, .filed, .filed, .filed])
        XCTAssertNil(cut.pieces[0].overlay)
    }

    func testOnlyBRollShotsAreLaidOver() {
        XCTAssertTrue(isBRollShot(Shot(id: 1, title: "x", cameraDirection: "B-ROLL")))
        XCTAssertTrue(isBRollShot(Shot(id: 1, title: "x", cameraDirection: "broll wide")))
        XCTAssertFalse(isBRollShot(Shot(id: 1, title: "x", cameraDirection: "CLOSE UP")))
        XCTAssertFalse(isBRollShot(Shot(id: 1, title: "x")))
    }

    private func seconds(_ value: String) -> Double {
        let body = value.hasSuffix("s") ? String(value.dropLast()) : value
        let parts = body.split(separator: "/")
        guard parts.count == 2, let top = Double(parts[0]), let bottom = Double(parts[1]) else { return Double(body) ?? -1 }
        return top / bottom
    }

    func testTheOverlayStartsWhereTheLineEndsLessItsLength() throws {
        let cut = roughCut(outline: outline, plan: plan, records: records, assignments: assignments)
        let xml = roughCutFCPXML(name: "Duck", eventName: "E", cut: cut, records: records)
        let line = try XCTUnwrap(xml.split(separator: "\n").first { $0.contains("lane=\"1\"") }.map(String.init))
        func attribute(_ name: String) -> String {
            guard let range = line.range(of: " \(name)=\"") else { return "" }
            return String(line[range.upperBound...].prefix { $0 != "\"" })
        }
        // The talking piece starts 2 s into C0001; the leg shot comes in 4 s later, from 5 s into its own clip
        XCTAssertEqual(seconds(attribute("offset")), 6, accuracy: 0.05, line)
        XCTAssertEqual(seconds(attribute("start")), 5, accuracy: 0.05, line)
        XCTAssertEqual(seconds(attribute("duration")), 4, accuracy: 0.05, line)
    }
}
