import XCTest
@testable import FilmColabKit

final class SlateTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook", shots: [
            Shot(id: 11, title: "Hello", duration: 6, markdownContent: "Today we build a robot arm from three small servos."),
        ]),
        StoryboardScene(id: 2, title: "Wiring", shots: [
            Shot(id: 21, title: "Pins", duration: 5, markdownContent: "The servo has three wires to connect up."),
            Shot(id: 22, title: "Close up", duration: 3),
        ]),
    ])

    /// A clip that hears `text`, one word a second from `from`.
    private func record(_ name: String, _ text: String, from: Double = 0) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: from + Double(index), end: from + Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: 60, words: words, frameRate: 25,
                          width: 1920, height: 1080, silences: [])
    }

    private func slate(_ text: String, from: Double = 0) -> SpokenSlate? {
        spokenSlate(in: record("A", text, from: from))
    }

    func testNumberWordsAndDigitsBothWork() {
        XCTAssertEqual(slate("Scene three, take two. Today we build"),
                       SpokenSlate(scene: 3, take: 2, span: TimeSpan(start: 0, end: 3.8)))
        XCTAssertEqual(slate("scene 3 take 2"), SpokenSlate(scene: 3, take: 2, span: TimeSpan(start: 0, end: 3.8)))
        XCTAssertEqual(slate("Scene 2, shot 1, take 4."),
                       SpokenSlate(scene: 2, shot: 1, take: 4, span: TimeSpan(start: 0, end: 5.8)))
        XCTAssertEqual(slate("scene twenty one take twelve")?.scene, 21)
        XCTAssertEqual(slate("scene twenty-one take twelve")?.take, 12)
        XCTAssertEqual(slate("Scene number two take one")?.scene, 2)
        XCTAssertEqual(slate("okay scene two take three and action")?.span, TimeSpan(start: 1, end: 4.8))
    }

    func testAShotWithAPointIsASceneAndItsShot() {
        XCTAssertEqual(slate("shot two point one"), SpokenSlate(scene: 2, shot: 1, span: TimeSpan(start: 0, end: 3.8)))
        XCTAssertEqual(slate("Shot 2.1, take 3."), SpokenSlate(scene: 2, shot: 1, take: 3, span: TimeSpan(start: 0, end: 3.8)))
        XCTAssertEqual(slate("scene 2.2 take one")?.shot, 2)
        XCTAssertEqual(slate("scene two shot two point one take five"),
                       SpokenSlate(scene: 2, shot: 1, take: 5, span: TimeSpan(start: 0, end: 7.8)))
        XCTAssertEqual(slate("scene two take one shot three")?.shot, 3, "a take can come before the shot")
        XCTAssertEqual(slate("scene two take to")?.take, 2, "a number heard as another word still counts after take")
        XCTAssertEqual(slate("scene two take 2 the servo")?.text, "Scene 2, take 2")
    }

    func testOrdinaryTalkIsNotASlate() {
        XCTAssertNil(slate("today we build a robot arm"))
        XCTAssertNil(slate("shot two of the arm"), "a shot needs its scene")
        XCTAssertNil(slate("take two"))
        XCTAssertNil(slate("so in this build we have one more scene three servos move"),
                     "a scene and a number in the middle of a sentence is not a slate")
        XCTAssertNil(slate("scene for the camera"))
        XCTAssertNil(slate("scene three take two", from: 40), "a slate is said at the start")
        XCTAssertNil(spokenSlate(in: record("A", "")))
        XCTAssertEqual(slate("scene three"), SpokenSlate(scene: 3, span: TimeSpan(start: 0, end: 1.8)))
    }

    func testASlateFilesItsClipAheadOfItsWords() {
        // The clip says scene one's line, but its slate says scene two, shot two
        let slated = record("Slated", "scene two shot two take one today we build a robot arm from three small servos")
        let other = record("Other", "scene nine take one hello there")
        let plain = record("Plain", "the servo has three wires to connect up")
        let records = [slated, other, plain]
        let slates = spokenSlates(in: records, outline: outline)
        XCTAssertEqual(Array(slates.keys), ["/Clips/Slated.mov"], "the project has no scene nine")
        let placed = slateAssignments(slates, outline: outline)
        XCTAssertEqual(placed["/Clips/Slated.mov"], ClipAssignment(sceneID: 2, shotID: 22))

        let clips = FootageMatcher().match(records, to: outline)
        let sort = sortFootage(clips, outline: outline, slates: placed)
        XCTAssertTrue(sort.scenes[0].clips.isEmpty, "not under the scene whose line it says")
        XCTAssertEqual(sort.scenes[1].clips.map(\.clip.clipName), ["Plain", "Slated"])
        let row = sort.scenes[1].clips[1]
        XCTAssertEqual(row.guessedBy, .slate)
        XCTAssertFalse(row.byHand)
        XCTAssertEqual(row.shots.map(\.id), [22])
        XCTAssertEqual(sort.unsorted.map(\.clipName), ["Other"])

        // A hand wins over a slate
        let byHand = sortFootage(clips, outline: outline, assignments: ["/Clips/Slated.mov": ClipAssignment(sceneID: 1)],
                                 slates: placed)
        XCTAssertEqual(byHand.scenes[0].clips.map(\.clip.clipName), ["Slated"])
        XCTAssertTrue(byHand.scenes[0].clips[0].byHand)
        XCTAssertTrue(byHand.scenes[1].clips.map(\.clip.clipName) == ["Plain"])
    }

    func testTheSlateIsRejected() {
        let slates = ["/Clips/A.mov": SpokenSlate(scene: 2, take: 1, span: TimeSpan(start: 1, end: 4))]
        let plan = TrimPlan(marks: [
            "/Clips/A.mov": [TrimMark(kind: .offScript, span: TimeSpan(start: 0.5, end: 4.1)),
                             TrimMark(kind: .keeper, span: TimeSpan(start: 3.5, end: 9), shotID: 21, lineIndex: 0,
                                      line: "said", score: 1)],
            "/Clips/B.mov": [TrimMark(kind: .silence, span: TimeSpan(start: 0, end: 3))],
        ])
        let marked = markSlates(plan, slates: slates)
        let mine = marked.marks(of: "/Clips/A.mov")
        XCTAssertEqual(mine.map(\.kind), [.offScript, .slate, .keeper], "a sliver left after the slate is dropped")
        XCTAssertEqual(mine[0].span, TimeSpan(start: 0.5, end: 1))
        XCTAssertEqual(mine[1].span, TimeSpan(start: 1, end: 4))
        XCTAssertEqual(mine[1].line, "Scene 2, take 1")
        XCTAssertEqual(mine[2].span, TimeSpan(start: 4, end: 9))
        XCTAssertEqual(mine[2].shotID, 21)
        XCTAssertEqual(marked.marks(of: "/Clips/B.mov"), plan.marks(of: "/Clips/B.mov"))
        XCTAssertTrue(TrimKind.slate.isRejected)

        let clip = MarkedClip(record: record("A", ""), marks: mine)
        let xml = footageFCPXML(eventName: "Shoot", clips: [clip])
        XCTAssertTrue(xml.contains("<rating start=\"2500/2500s\" duration=\"7500/2500s\" value=\"reject\" note=\"Slate\"/>"))
    }
}
