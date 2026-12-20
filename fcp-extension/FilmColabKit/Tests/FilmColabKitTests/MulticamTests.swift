import XCTest
@testable import FilmColabKit

final class MulticamTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook, intro", shots: [
            Shot(id: 11, title: "Hello", duration: 6, markdownContent: "Today we build a robot arm."),
        ]),
    ])

    private func record(_ name: String, duration: Double = 60, fps: Double = 25, camera: String? = nil,
                        sourceStart: Double? = nil, picture: Bool = true) -> Transcript {
        Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: [], frameRate: fps,
                   width: picture ? 1920 : nil, height: picture ? 1080 : nil, camera: camera, silences: [],
                   sourceStart: sourceStart)
    }

    private func member(_ name: String, _ role: CameraRole, start: Double, duration: Double = 60) -> AngleMember {
        AngleMember(path: "/Clips/\(name).mov", clipName: name, role: role, start: start, duration: duration)
    }

    private func isWellFormed(_ xml: String) -> Bool {
        XMLParser(data: Data(xml.utf8)).parse()
    }

    func testAnAngleKeepsItsNameUnlessItIsChanged() {
        var names = AngleNames()
        XCTAssertEqual(names.name(of: .main), "Main")
        names.rename(.main, to: "  Overhead ")
        names.rename(.phone, to: "Close up")
        XCTAssertEqual(names.name(of: .main), "Overhead")
        XCTAssertEqual(names.name(of: .phone), "Close up")
        XCTAssertEqual(names.name(of: .insta360), "Insta360")
        names.rename(.main, to: "")
        names.rename(.phone, to: "iPhone")
        XCTAssertEqual(names, AngleNames(), "the default name is not kept as a change")
        let saved = try? JSONEncoder().encode(AngleNames(custom: ["main": "Overhead"]))
        XCTAssertEqual(saved.flatMap { try? JSONDecoder().decode(AngleNames.self, from: $0) }?.name(of: .main), "Overhead")
    }

    func testOneCameraIsOneAngleUnlessItsClipsOverlap() {
        let group = AngleGroup(members: [
            member("Main", .main, start: 0),
            member("Wide1", .insta360, start: 0, duration: 20),
            member("Wide2", .insta360, start: 30, duration: 20),
            member("Wide3", .insta360, start: 10, duration: 15),
        ])
        let angles = multicamAngles(of: group, names: AngleNames(custom: ["main": "Overhead"]))
        XCTAssertEqual(angles.map(\.name), ["Overhead", "Insta360", "Insta360 2"])
        XCTAssertEqual(angles.map(\.id), ["angle-main", "angle-insta360", "angle-insta360-2"])
        XCTAssertEqual(angles[1].members.map(\.clipName), ["Wide1", "Wide2"], "one after another shares an angle")
        XCTAssertEqual(angles[2].members.map(\.clipName), ["Wide3"])
    }

    func testAGroupIsNamedAfterItsScene() {
        let group = AngleGroup(members: [member("C0012", .main, start: 0), member("IMG_1", .phone, start: 1)])
        XCTAssertEqual(angleGroupName(of: group), "C0012 angles")
        XCTAssertEqual(angleGroupName(of: group, scene: "2 Wiring"), "2 Wiring (C0012)")
    }

    func testTheMulticamClipPlacesEveryAngleByWhenItStarted() throws {
        // The phone films at 30 frames a second and started 4.32 seconds after the main camera
        let records = [record("Main"), record("Phone", duration: 30, fps: 30, sourceStart: 10),
                       record("Zoom", duration: 50, picture: false)]
        let group = AngleGroup(members: [member("Main", .main, start: 0), member("Zoom", .sound, start: 2, duration: 50),
                                         member("Phone", .phone, start: 4.32, duration: 30)])
        let xml = try XCTUnwrap(multicamFCPXML(eventName: "Shoot & tell", groups: [group], records: records,
                                               scenes: [group.id: "1 Hook"]))
        XCTAssertTrue(isWellFormed(xml))
        XCTAssertTrue(xml.contains("<event name=\"Shoot &amp; tell\">"))
        XCTAssertTrue(xml.contains("<media id=\"m1\" name=\"1 Hook (Main)\">"))
        XCTAssertTrue(xml.contains("<multicam format=\"f1\" tcStart=\"0s\" tcFormat=\"NDF\">"))
        XCTAssertTrue(xml.contains("<format id=\"f1\" frameDuration=\"100/2500s\" width=\"1920\" height=\"1080\"/>"),
                      "the main camera sets the size and frame rate")
        // Main, then sound, then the phone
        let main = try XCTUnwrap(xml.range(of: "<mc-angle name=\"Main\" angleID=\"angle-main\">"))
        let sound = try XCTUnwrap(xml.range(of: "<mc-angle name=\"Sound\" angleID=\"angle-sound\">"))
        let phone = try XCTUnwrap(xml.range(of: "<mc-angle name=\"iPhone\" angleID=\"angle-phone\">"))
        XCTAssertTrue(main.lowerBound < sound.lowerBound && sound.lowerBound < phone.lowerBound)
        XCTAssertTrue(xml.contains("<asset-clip ref=\"a1\" name=\"Main\" offset=\"0s\" start=\"0s\" duration=\"150000/2500s\" format=\"f1\" tcFormat=\"NDF\"/>"))
        // 4.32 seconds is 108 of the multicam clip's frames
        XCTAssertTrue(xml.contains("<gap name=\"Gap\" offset=\"0s\" start=\"0s\" duration=\"10800/2500s\"/>"))
        // The phone plays from its own first frame, counted in its own frames, for 30 seconds
        XCTAssertTrue(xml.contains("name=\"Phone\" offset=\"10800/2500s\" start=\"30000/3000s\" duration=\"75000/2500s\""))
        XCTAssertTrue(xml.contains("name=\"Zoom\" offset=\"5000/2500s\" start=\"0s\" duration=\"125000/2500s\" tcFormat=\"NDF\"/>"),
                      "a sound recorder has no picture format")
        // The clip is as long as its longest angle, and the main camera is seen and heard
        XCTAssertTrue(xml.contains("<mc-clip ref=\"m1\" name=\"1 Hook (Main)\" start=\"0s\" duration=\"150000/2500s\">"))
        XCTAssertTrue(xml.contains("<mc-source angleID=\"angle-main\" srcEnable=\"all\"/>"))
    }

    func testWithNoMainCameraTheRecorderIsHeardAndACameraSeen() throws {
        let records = [record("Zoom", picture: false), record("Phone")]
        let group = AngleGroup(members: [member("Zoom", .sound, start: 0), member("Phone", .phone, start: 1)])
        let xml = try XCTUnwrap(multicamFCPXML(eventName: "Shoot", groups: [group], records: records))
        XCTAssertTrue(isWellFormed(xml))
        XCTAssertTrue(xml.contains("<mc-source angleID=\"angle-phone\" srcEnable=\"video\"/>"))
        XCTAssertTrue(xml.contains("<mc-source angleID=\"angle-sound\" srcEnable=\"audio\"/>"))
        XCTAssertTrue(xml.contains("name=\"Zoom angles\""))
    }

    func testNothingIsWrittenForClipsThatWereNotRead() {
        let group = AngleGroup(members: [member("Gone", .main, start: 0), member("Lost", .phone, start: 1)])
        XCTAssertNil(multicamFCPXML(eventName: "Shoot", groups: [group], records: []))
        XCTAssertNil(multicamFCPXML(eventName: "Shoot", groups: [], records: [record("Main")]))
    }

    func testEachAngleCarriesItsNameAndTheGroupsKeyword() {
        let records = [record("Main", camera: "Sony ILCE-7M4"), record("Phone", camera: "iPhone 16 Pro"), record("Alone")]
        let clips = FootageMatcher().match(records, to: outline)
        let filed = ["/Clips/Main.mov": ClipAssignment(sceneID: 1), "/Clips/Phone.mov": ClipAssignment(sceneID: 1),
                     "/Clips/Alone.mov": ClipAssignment(sceneID: 1)]
        let sort = sortFootage(clips, outline: outline, assignments: filed)
        let group = AngleGroup(members: [member("Main", .main, start: 0), member("Phone", .phone, start: 2)])
        XCTAssertEqual(angleGroupScenes([group], sort: sort, outline: outline), [group.id: "1 Hook, intro"])

        let marked = markedClips(sort: sort, plan: nil, records: records, outline: outline, groups: [group],
                                 names: AngleNames(custom: ["phone": "Close up"]))
        let byName = Dictionary(marked.map { ($0.record.clipName, $0) }, uniquingKeysWith: { first, _ in first })
        XCTAssertEqual(byName["Main"]?.angle, "Main")
        XCTAssertEqual(byName["Main"]?.cameraName, "Sony ILCE-7M4")
        XCTAssertEqual(byName["Phone"]?.angle, "Close up")
        XCTAssertNil(byName["Alone"]?.angle, "a clip on its own is left as it is")
        XCTAssertNil(byName["Alone"]?.cameraName)
        XCTAssertEqual(byName["Phone"]?.keywords.map(\.value), ["1 Hook, intro", "Angles: 1 Hook, intro (Main)"])
        XCTAssertEqual(byName["Alone"]?.keywords.map(\.value), ["1 Hook, intro"])

        let xml = footageFCPXML(eventName: "Shoot", clips: marked)
        XCTAssertTrue(isWellFormed(xml))
        XCTAssertTrue(xml.contains("<md key=\"com.apple.proapps.angle\" value=\"Close up\"/>"))
        XCTAssertTrue(xml.contains("<md key=\"com.apple.proapps.mio.cameraName\" value=\"iPhone 16 Pro\"/>"))
        // A comma would make two keywords of one
        XCTAssertTrue(xml.contains("value=\"Angles: 1 Hook intro (Main)\"/>"))
        XCTAssertTrue(xml.contains("value=\"1 Hook intro\"/>"))
        XCTAssertFalse(xml.components(separatedBy: "\n").contains { $0.contains("<keyword") && $0.contains(",") })
        XCTAssertTrue(xml.contains("<md key=\"com.apple.proapps.scene\" value=\"1 Hook, intro\"/>"), "the scene field keeps it")
        XCTAssertEqual(keywordText(" a ,, b,c "), "a b c")
    }

    func testTheRoughCutUsesTheMulticamClipWhereAnglesAreGrouped() {
        let records = [record("Main"), record("Phone"), record("Solo")]
        let plan = TrimPlan(marks: [
            "/Clips/Main.mov": [TrimMark(kind: .keeper, span: TimeSpan(start: 2, end: 6), shotID: 11, lineIndex: 0,
                                         line: "said", score: 1)],
        ])
        let cut = roughCut(outline: outline, plan: plan, records: records)
        // The phone started three seconds before the main camera
        let group = AngleGroup(members: [member("Main", .main, start: 3), member("Phone", .phone, start: 0)])
        let xml = roughCutFCPXML(name: "Cut", eventName: "Shoot", cut: cut, records: records, groups: [group],
                                 groupScenes: [group.id: "1 Hook"])
        XCTAssertTrue(isWellFormed(xml))
        XCTAssertTrue(xml.contains("<media id=\"m1\" name=\"1 Hook (Main)\">"))
        // Two seconds into the main clip is five seconds into the multicam clip
        XCTAssertTrue(xml.contains("<mc-clip ref=\"m1\" name=\"1.1 Hello\" offset=\"0s\" start=\"12500/2500s\" duration=\"10000/2500s\">"))
        XCTAssertTrue(xml.contains("<mc-source angleID=\"angle-main\" srcEnable=\"all\"/>"))
        XCTAssertTrue(xml.contains("<note>FilmColab shot 11</note>"))
        XCTAssertTrue(xml.contains("<chapter-marker start=\"12500/2500s\""))

        // Without groups the clip goes in as itself, as before
        let plain = roughCutFCPXML(name: "Cut", eventName: "Shoot", cut: cut, records: records)
        XCTAssertFalse(plain.contains("<mc-clip"))
        XCTAssertFalse(plain.contains("<media id"))
        XCTAssertTrue(plain.contains("<asset-clip ref=\"a1\" name=\"1.1 Hello\" offset=\"0s\" start=\"5000/2500s\""))
    }
}
