import XCTest
@testable import FilmColabKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

final class StubTransport: HTTPTransport, @unchecked Sendable {
    var responses: [String: (Int, String)] = [:]
    private(set) var requests: [URLRequest] = []

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        let key = request.url!.path + (request.url!.query.map { "?\($0)" } ?? "")
        guard let (status, body) = responses[key] ?? responses[request.url!.path] else {
            throw URLError(.cannotConnectToHost)
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        return (Data(body.utf8), response)
    }
}

final class FormattingTests: XCTestCase {
    func testLengths() {
        XCTAssertEqual(formatLength(14), "14s")
        XCTAssertEqual(formatLength(65), "1m 5s")
        XCTAssertEqual(formatLength(120), "2m")
        XCTAssertEqual(formatLength(-3), "0s")
    }

    func testPositions() {
        XCTAssertEqual(formatPosition(14), "0:14")
        XCTAssertEqual(formatPosition(65), "1:05")
    }

    func testCounts() {
        XCTAssertEqual(countOf(1, "shot"), "1 shot")
        XCTAssertEqual(countOf(3, "shot"), "3 shots")
    }
}

final class ServerAddressTests: XCTestCase {
    func testAddsHTTPS() {
        XCTAssertEqual(serverURL(from: " filmcolab.net ")?.absoluteString, "https://filmcolab.net")
    }

    func testDropsPath() {
        XCTAssertEqual(serverURL(from: "https://www.filmcolab.net/projects/")?.absoluteString,
                       "https://www.filmcolab.net")
    }

    func testPlainHTTPOnlyForLocalServers() {
        XCTAssertEqual(serverURL(from: "http://localhost:8000")?.absoluteString, "http://localhost:8000")
        XCTAssertEqual(serverURL(from: "http://192.168.2.3:8000")?.absoluteString, "http://192.168.2.3:8000")
        XCTAssertNil(serverURL(from: "http://filmcolab.net"))
    }

    func testRejectsEmpty() {
        XCTAssertNil(serverURL(from: "  "))
    }

    func testTokenShape() {
        XCTAssertTrue(looksLikeAPIToken("fc_abc"))
        XCTAssertFalse(looksLikeAPIToken("fc_"))
        XCTAssertFalse(looksLikeAPIToken("eyJhbGciOi"))
    }
}

final class OutlineTests: XCTestCase {
    func testDefaultsAndOffsets() {
        let outline = StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Intro", shots: [Shot(id: 10, title: "Wide", duration: 5),
                                                  Shot(id: 11, title: "Close")]),
            StoryboardScene(id: 2, title: "Build", shots: [Shot(id: 20, title: "Hands", duration: 8)])
        ])
        XCTAssertEqual(outline.scenes[0].seconds, 8)
        XCTAssertEqual(outline.totalSeconds, 16)
        XCTAssertEqual(outline.shotStarts, [10: 0, 11: 5, 20: 8])
    }

    func testScriptPrefersDialogue() {
        XCTAssertEqual(Shot(id: 1, title: "A", dialogue: " Hello ", markdownContent: "notes").script, "Hello")
        XCTAssertEqual(Shot(id: 1, title: "A", dialogue: "", markdownContent: "notes").script, "notes")
        XCTAssertNil(Shot(id: 1, title: "A").script)
    }
}

final class ClientTests: XCTestCase {
    let base = URL(string: "https://filmcolab.test")!

    func testSendsBearerToken() async throws {
        let stub = StubTransport()
        stub.responses["/api/auth/me"] = (200, #"{"username":"kev","email":"k@example.com","id":1}"#)
        let client = FilmColabClient(baseURL: base, token: " fc_secret ", transport: stub)
        let account = try await client.account()
        XCTAssertEqual(account.displayName, "kev")
        XCTAssertEqual(stub.requests.first?.value(forHTTPHeaderField: "Authorization"), "Bearer fc_secret")
    }

    func testPagesThroughStoryboards() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards?page=1&page_size=100"] =
            (200, #"{"storyboards":[{"id":1,"title":"One","duration_seconds":30}],"total":2,"page":1,"page_size":100}"#)
        stub.responses["/api/storyboards?page=2&page_size=100"] =
            (200, #"{"storyboards":[{"id":2,"title":"Two"}],"total":2,"page":2,"page_size":100}"#)
        let client = FilmColabClient(baseURL: base, token: "fc_x", transport: stub)
        let boards = try await client.storyboards()
        XCTAssertEqual(boards.map(\.title), ["One", "Two"])
        XCTAssertEqual(boards.first?.durationSeconds, 30)
    }

    func testDecodesHierarchy() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/cards/hierarchy"] = (200, """
        {"scenes":[{"id":1,"storyboard_id":7,"card_type":"scene","title":"Intro","position":0,
          "created_at":"2026-12-01T10:00:00","updated_at":"2026-12-01T10:00:00","is_collapsed":false,
          "shots":[{"id":2,"storyboard_id":7,"card_type":"shot","title":"Wide","position":0,
            "duration":4,"camera_direction":"Wide shot","dialogue":"Hi","shot_status":"planned",
            "created_at":"2026-12-01T10:00:00","updated_at":"2026-12-01T10:00:00"}]}],
         "total_scenes":1,"total_shots":1}
        """)
        let client = FilmColabClient(baseURL: base, token: "fc_x", transport: stub)
        let outline = try await client.outline(of: 7)
        XCTAssertEqual(outline.scenes.first?.shots.first?.cameraDirection, "Wide shot")
        XCTAssertEqual(outline.totalSeconds, 4)
    }

    func testMapsStatusCodes() async {
        let stub = StubTransport()
        stub.responses["/api/auth/me"] = (401, #"{"detail":"Invalid token"}"#)
        stub.responses["/api/storyboards/1/cards/hierarchy"] = (403, "{}")
        stub.responses["/api/storyboards/2/cards/hierarchy"] = (404, "{}")
        stub.responses["/api/storyboards/3/cards/hierarchy"] = (500, "{}")
        stub.responses["/api/storyboards/4/cards/hierarchy"] = (200, "not json")
        let client = FilmColabClient(baseURL: base, token: "fc_x", transport: stub)
        await assertThrows(.badToken) { _ = try await client.account() }
        await assertThrows(.noAccess) { _ = try await client.outline(of: 1) }
        await assertThrows(.notFound) { _ = try await client.outline(of: 2) }
        await assertThrows(.server(500)) { _ = try await client.outline(of: 3) }
        await assertThrows(.unreadable) { _ = try await client.outline(of: 4) }
        await assertThrows(.unreachable) { _ = try await client.outline(of: 5) }
    }

    func testWebURL() {
        let client = FilmColabClient(baseURL: base, token: "fc_x", transport: StubTransport())
        XCTAssertEqual(client.webURL(of: 9).absoluteString, "https://filmcolab.test/storyboards/9")
    }

    private func assertThrows(_ expected: FilmColabError, _ body: () async throws -> Void,
                              file: StaticString = #filePath, line: UInt = #line) async {
        do {
            try await body()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? FilmColabError, expected, file: file, line: line)
        }
    }
}

final class TimelineMapTests: XCTestCase {
    let map = TimelineMap(projectName: "Factory tour", cards: [
        .init(cardID: 1, cardType: "scene", start: 0, duration: 5),
        .init(cardID: 2, start: 5, duration: 4),
        .init(cardID: 3, start: 9, duration: 5)
    ])

    func testMatchesTheExportedProjectName() {
        XCTAssertTrue(map.matches(sequenceName: "Factory tour"))
        XCTAssertTrue(map.matches(sequenceName: "factory TOUR"))
        XCTAssertTrue(map.matches(sequenceName: "Factory tour 2"))
        XCTAssertFalse(map.matches(sequenceName: "Factory tour cut"))
        XCTAssertFalse(map.matches(sequenceName: "SECO Day"))
        XCTAssertFalse(map.matches(sequenceName: nil))
    }

    func testCardUnderThePlayhead() {
        XCTAssertEqual(map.card(at: 0)?.cardID, 1)
        XCTAssertEqual(map.card(at: 8.9)?.cardID, 2)
        XCTAssertEqual(map.card(at: 9)?.cardID, 3)
        XCTAssertNil(map.card(at: 14))
        XCTAssertNil(map.card(at: -1))
        XCTAssertEqual(map.duration, 14)
    }

    func testStartOfACard() {
        XCTAssertEqual(map.start(of: 3), 9)
        XCTAssertNil(map.start(of: 99))
    }
}

final class ExportClientTests: XCTestCase {
    let base = URL(string: "https://filmcolab.test")!

    func testFetchesDragAndTimelineDocuments() async throws {
        let stub = StubTransport()
        stub.responses["/api/export/storyboards/7/fcpxml/cards/3"] = (200, "<fcpxml/>")
        stub.responses["/api/export/storyboards/7/fcpxml/project"] = (200, "<fcpxml version=\"1.11\"/>")
        stub.responses["/api/export/storyboards/7/fcpxml/timeline"] =
            (200, #"{"project_name":"Tour","duration":5,"cards":[{"card_id":3,"card_type":"shot","title":"Wide","start":0,"duration":5}]}"#)
        stub.responses["/api/export/storyboards/7/fcpxml/cards/4"] = (400, "{}")
        let client = FilmColabClient(baseURL: base, token: "fc_x", transport: stub)
        let clip = try await client.clipFCPXML(storyboardID: 7, cardID: 3)
        XCTAssertEqual(String(decoding: clip, as: UTF8.self), "<fcpxml/>")
        _ = try await client.projectFCPXML(storyboardID: 7)
        let map = try await client.timeline(of: 7)
        XCTAssertEqual(map.cards.first?.title, "Wide")
        do {
            _ = try await client.clipFCPXML(storyboardID: 7, cardID: 4)
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? FilmColabError, .empty)
        }
    }
}

final class PlayheadMapperTests: XCTestCase {
    // Companion clock: Wide 0-5, Close 5-8 (3s default), Hands 8-16; the note takes no time.
    let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Intro", shots: [Shot(id: 10, title: "Wide", duration: 5),
                                                      Shot(id: 11, title: "Close"),
                                                      Shot(id: 12, title: "Note", cardType: "note")]),
        StoryboardScene(id: 2, title: "Build", shots: [Shot(id: 20, title: "Hands", duration: 8)])
    ])
    // Export clock: scene cards take 5s and shots without a length 5s.
    let map = TimelineMap(projectName: "Robot", cards: [
        .init(cardID: 1, cardType: "scene", start: 0, duration: 5),
        .init(cardID: 10, start: 5, duration: 5),
        .init(cardID: 11, start: 10, duration: 5),
        .init(cardID: 2, cardType: "scene", start: 15, duration: 5),
        .init(cardID: 20, start: 20, duration: 8)
    ])

    var mapper: PlayheadMapper { PlayheadMapper(outline: outline, map: map) }

    func testNotesTakeNoTime() {
        XCTAssertEqual(outline.shotStarts[20], 8)
        XCTAssertNil(outline.shotStarts[12])
        XCTAssertEqual(outline.totalSeconds, 16)
    }

    func testExportToCompanion() {
        XCTAssertEqual(mapper.companionSeconds(fromExport: 2), 0)        // scene card: its first shot
        XCTAssertEqual(mapper.companionSeconds(fromExport: 6.5), 1.5)    // into Wide
        XCTAssertEqual(mapper.companionSeconds(fromExport: 14), 8)       // Close is 3s here, clamped
        XCTAssertEqual(mapper.companionSeconds(fromExport: 17), 8)       // scene Build: Hands
        XCTAssertEqual(mapper.companionSeconds(fromExport: 22), 10)
        XCTAssertNil(mapper.companionSeconds(fromExport: 40))
    }

    func testCompanionToExport() {
        XCTAssertEqual(mapper.exportSeconds(fromCompanion: 0), 5)
        XCTAssertEqual(mapper.exportSeconds(fromCompanion: 6), 11)
        XCTAssertEqual(mapper.exportSeconds(fromCompanion: 9), 21)
        XCTAssertEqual(mapper.exportSeconds(fromCompanion: -2), 5)
        XCTAssertEqual(mapper.exportSeconds(fromCompanion: 100), 28)
    }
}

final class PairingTests: XCTestCase {
    func testDecodesAndParsesExpiry() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/teleprompter/pairing"] = (200, """
        {"code":"abc","url":"/storyboards/7/teleprompter?mode=display&mirror=1&pair=abc",
         "absolute_url":"https://filmcolab.test/storyboards/7/teleprompter?mode=display&mirror=1&pair=abc",
         "qr_svg":"<svg/>","expires_at":"2026-12-13T10:15:00.123456"}
        """)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let pairing = try await client.pairing(for: 7)
        XCTAssertEqual(stub.requests.first?.httpMethod, "POST")
        XCTAssertEqual(pairing.code, "abc")
        XCTAssertTrue(pairing.absoluteURL.hasSuffix("pair=abc"))
        let expires = try XCTUnwrap(pairing.expiresAt)
        XCTAssertEqual(expires.timeIntervalSince1970, 1_797_156_900.123, accuracy: 0.01)
        XCTAssertTrue(pairing.isExpired(at: expires.addingTimeInterval(1)))
        XCTAssertFalse(pairing.isExpired(at: expires.addingTimeInterval(-60)))
    }

    func testZonedExpiry() {
        XCTAssertNotNil(Pairing(code: "a", absoluteURL: "", expiresAtText: "2026-12-13T10:15:00+00:00").expiresAt)
        XCTAssertNotNil(Pairing(code: "a", absoluteURL: "", expiresAtText: "2026-12-13T10:15:00Z").expiresAt)
        XCTAssertNil(Pairing(code: "a", absoluteURL: "", expiresAtText: "soon").expiresAt)
    }

    func testHostedPageURLCarriesTheTokenInTheFragment() {
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_secret",
                                     transport: StubTransport())
        let url = client.hostedPageURL("storyboards/7/companion")
        XCTAssertEqual(url.absoluteString, "https://filmcolab.test/storyboards/7/companion#token=fc_secret")
    }
}

final class HostDropTests: XCTestCase {
    func testMarkersMessage() throws {
        let drop = try XCTUnwrap(HostDrop(type: "markers", body: [
            "name": "Robot_arm_comments.fcpxml", "count": NSNumber(value: 3), "fcpxml": "<fcpxml/>",
        ]))
        XCTAssertEqual(drop, .markers(name: "Robot_arm_comments.fcpxml", count: 3, fcpxml: "<fcpxml/>"))
        XCTAssertEqual(drop.heading, "Drag 3 notes to the timeline")
        XCTAssertEqual(drop.dragName, "Robot_arm_comments")
        XCTAssertEqual(drop.fcpxmlData, Data("<fcpxml/>".utf8))
    }

    func testOneNoteAndMissingFields() throws {
        let one = try XCTUnwrap(HostDrop(type: "markers", body: ["count": NSNumber(value: 1), "fcpxml": "<x/>"]))
        XCTAssertEqual(one.heading, "Drag 1 note to the timeline")
        XCTAssertEqual(one.dragName, "FilmColab notes")
        let uncounted = try XCTUnwrap(HostDrop(type: "markers", body: ["fcpxml": "<x/>"]))
        XCTAssertEqual(uncounted.heading, "Drag the notes to the timeline")
    }

    func testTitleMessage() throws {
        let drop = try XCTUnwrap(HostDrop(type: "title", body: ["text": "  VCC ·\n GND ", "seconds": NSNumber(value: 4)]))
        XCTAssertEqual(drop, .title(text: "VCC · GND", seconds: 4))
        XCTAssertEqual(drop.heading, "Drag \u{201C}VCC · GND\u{201D} as a title")
        XCTAssertEqual(drop.detail, "Drop on the timeline. It lands as a 4s Basic Title.")
        XCTAssertNil(drop.fcpxmlData)
        let long = try XCTUnwrap(HostDrop(type: "title", body: ["text": String(repeating: "a", count: 50)]))
        XCTAssertEqual(long.heading, "Drag \u{201C}\(String(repeating: "a", count: 39))…\u{201D} as a title")
        XCTAssertEqual(long, .title(text: String(repeating: "a", count: 50), seconds: 3))
        XCTAssertNil(HostDrop(type: "title", body: ["text": "   "]))
    }

    func testTitleFCPXMLRequest() async throws {
        let transport = StubTransport()
        transport.responses["/api/export/storyboards/7/fcpxml/title"] = (200, "<fcpxml/>")
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: transport)
        let data = try await client.titleFCPXML(storyboardID: 7, text: "A & B", seconds: 4)
        XCTAssertEqual(String(decoding: data, as: UTF8.self), "<fcpxml/>")
        let query = try XCTUnwrap(transport.requests.first?.url?.query)
        XCTAssertTrue(query.contains("seconds=4.00"))
        XCTAssertTrue(query.contains("text=A%20%26%20B"), query)
    }

    func testScriptMarkersRequest() async throws {
        let transport = StubTransport()
        transport.responses["/api/export/storyboards/7/fcpxml/script-markers"] = (200, "<fcpxml/>")
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: transport)
        _ = try await client.scriptMarkersFCPXML(storyboardID: 7)
        XCTAssertNil(transport.requests.last?.url?.query)
        _ = try await client.scriptMarkersFCPXML(storyboardID: 7, sequence: "Cut & 2")
        XCTAssertEqual(transport.requests.last?.url?.query, "sequence=Cut%20%26%202")
    }

    func testCaptionsRequest() async throws {
        let transport = StubTransport()
        transport.responses["/api/export/storyboards/7/fcpxml/captions"] = (200, "<fcpxml/>")
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: transport)
        _ = try await client.captionsFCPXML(storyboardID: 7, sequence: "Cut 1")
        XCTAssertEqual(transport.requests.last?.url?.query, "sequence=Cut%201")
    }

    func testOtherMessagesAreIgnored() {
        XCTAssertNil(HostDrop(type: "seek", body: ["seconds": NSNumber(value: 2)]))
        XCTAssertNil(HostDrop(type: "markers", body: ["name": "a.fcpxml"]))
        XCTAssertNil(HostDrop(type: "markers", body: ["fcpxml": ""]))
    }
}

final class TakesTests: XCTestCase {
    private func transcript(_ name: String, _ text: String, from start: Double = 0) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: start + Double(index), end: start + Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: start + Double(words.count) + 5, words: words)
    }

    func testSpokenLinesLeaveOutWhatIsNotSaid() {
        let lines = spokenLines("! CLOSE UP\n## Pins\n@KEV\n(quietly)\nThe sensor has three pins.\n// B-roll: x\n>> CUT TO:\nConnect power.")
        XCTAssertEqual(lines, ["The sensor has three pins.", "Connect power."])
    }

    func testTokens() {
        XCTAssertEqual(matchTokens("It’s 3.3 volts, not 5!"), ["it's", "3", "3", "volts", "not", "5"])
        XCTAssertEqual(matchTokens("It's 3.3 volts, 'not' 5!"), ["it's", "3", "3", "volts", "not", "5"])
        XCTAssertEqual(matchTokens("Café  crème"), ["café", "crème"])
        XCTAssertEqual(matchTokens(" ' "), [])
    }

    func testBestTakeFirstAndSeveralTakesInOneClip() {
        let line = "The sensor has three pins power ground and signal"
        let clipA = transcript("A", "ok so the sensor has um three pins power ground and signal right uh the sensor has three pins power ground signal")
        let clipB = transcript("B", "the sensor has two pins")
        let takes = TakeMatcher().takes(of: line, in: [clipA, clipB])
        XCTAssertEqual(takes.count, 2, "two takes in A, B is too far off")
        XCTAssertEqual(takes[0].clipName, "A")
        XCTAssertEqual(takes[0].score, 1, accuracy: 0.001)
        XCTAssertEqual(takes[0].start, 2)
        XCTAssertEqual(takes[0].end, 11.8, accuracy: 0.001)
        XCTAssertEqual(takes[1].score, 8.0 / 9.0, accuracy: 0.001)
        XCTAssertEqual(takes[1].start, 14)
    }

    func testNoTakeForAnUnsaidLine() {
        XCTAssertTrue(TakeMatcher().takes(of: "Connect power to the 3.3 volt pin", in: [transcript("A", "hello there")]).isEmpty)
        XCTAssertTrue(TakeMatcher().takes(of: "", in: [transcript("A", "hello")]).isEmpty)
    }

    func testTakeFCPXML() {
        let take = TakeMatch(clipName: "IMG & 1", path: "/Clips/IMG 1.mov", start: 42, end: 49, score: 1)
        let xml = takeFCPXML(take, clipDuration: 60, frameRate: 29.97, width: 3840, height: 2160)
        XCTAssertTrue(xml.contains("frameDuration=\"1001/30000s\""))
        XCTAssertTrue(xml.contains("src=\"file:///Clips/IMG%201.mov\""))
        XCTAssertTrue(xml.contains("name=\"IMG &amp; 1\""))
        // 41.75s at 29.97 is frame 1251; 7.5s is 225 frames
        XCTAssertTrue(xml.contains("start=\"\(1251 * 1001)/30000s\" duration=\"\(225 * 1001)/30000s\""), xml)
        XCTAssertEqual(frameDuration(for: 25).0, 100)
        XCTAssertEqual(frameDuration(for: 25).1, 2500)
    }

    func testSetShotStatusSendsJSON() async throws {
        let transport = StubTransport()
        transport.responses["/api/storyboards/7/cards/12"] = (200, "{}")
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: transport)
        try await client.setShotStatus(storyboardID: 7, cardID: 12, status: "pickup")
        let request = try XCTUnwrap(transport.requests.last)
        XCTAssertEqual(request.httpMethod, "PUT")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try XCTUnwrap(request.httpBody)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: body) as? [String: String], ["shot_status": "pickup"])
    }
}

final class FootageTests: XCTestCase {
    private func transcript(_ name: String, _ text: String, recordedAt: Double? = nil) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: Double(words.count) + 5, words: words,
                          recordedAt: recordedAt, silences: [])
    }

    private var outline: StoryboardOutline {
        StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Hook", shots: [
                Shot(id: 11, title: "Hello", markdownContent: "@KEV\nToday we build a robot arm from a pico.\nOkay."),
                Shot(id: 12, title: "Arm moving", markdownContent: "! B-ROLL arm waving"),
            ]),
            StoryboardScene(id: 2, title: "Wiring the servo", shots: [
                Shot(id: 21, title: "Pins", markdownContent: "The servo has three wires power ground and signal."),
                Shot(id: 22, title: "Signal", markdownContent: "Connect the signal wire to pin fifteen."),
                Shot(id: 23, title: "Close", markdownContent: "Check every joint before you power it up."),
            ]),
        ])
    }

    func testOldRecordsStillDecodeAndAreReadAgain() throws {
        let old = #"{"clipName":"A","path":"/Clips/A.mov","duration":12,"words":[{"text":"hi","start":0,"end":1}]}"#
        let record = try JSONDecoder().decode(Transcript.self, from: Data(old.utf8))
        XCTAssertNil(record.silences)
        XCTAssertTrue(record.isStale(fileSize: nil, fileModified: nil))
    }

    func testAChangedFileIsStale() {
        let record = Transcript(clipName: "A", path: "/A.mov", duration: 1, words: [], silences: [],
                                fileSize: 100, fileModified: 5000)
        XCTAssertFalse(record.isStale(fileSize: 100, fileModified: 5000.4))
        XCTAssertFalse(record.isStale(fileSize: nil, fileModified: nil))
        XCTAssertTrue(record.isStale(fileSize: 101, fileModified: 5000))
        XCTAssertTrue(record.isStale(fileSize: 100, fileModified: 6000))
    }

    func testSilencesNeedQuietAndNoWords() {
        // 0.5s windows: loud for 2s, quiet for 3s, loud for 1s, quiet for 1s
        let levels: [Float] = [0.2, 0.2, 0.2, 0.2, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.2, 0.2, 0.001, 0.001]
        let found = silences(levels: levels, window: 0.5, words: [], duration: 7)
        XCTAssertEqual(found, [TimeSpan(start: 2, end: 5)], "the last quiet second is too short")
        // A quiet word in the middle of the gap splits it into two short ones
        let word = TranscriptWord(text: "um", start: 3.4, end: 3.6)
        XCTAssertTrue(silences(levels: levels, window: 0.5, words: [word], duration: 7).isEmpty)
    }

    func testAClipWithNoSoundIsOneSilence() {
        XCTAssertEqual(silences(levels: [], window: 0.1, words: [], duration: 30), [TimeSpan(start: 0, end: 30)])
        XCTAssertTrue(silences(levels: [], window: 0.1, words: [], duration: 1).isEmpty)
    }

    func testASilenceStopsAtTheEndOfTheClip() {
        let found = silences(levels: [0.5, 0.5, 0, 0, 0, 0], window: 1, words: [], duration: 5.5)
        XCTAssertEqual(found, [TimeSpan(start: 2, end: 5.5)])
    }

    func testCameraNames() {
        XCTAssertEqual(cameraName(make: "Apple", model: "iPhone 16 Pro", fileName: "IMG_1.MOV"), "iPhone 16 Pro")
        XCTAssertEqual(cameraName(make: "Sony", model: "ZV-E10", fileName: "C0001.MP4"), "Sony ZV-E10")
        XCTAssertEqual(cameraName(make: "Insta360", model: "Insta360 X4", fileName: "x.mp4"), "Insta360 X4")
        XCTAssertEqual(cameraName(make: nil, model: nil, fileName: "VID_20261201_101010_00_001.mp4"), "Insta360")
        XCTAssertEqual(cameraName(make: nil, model: " ", fileName: "IMG_4412.mov"), "iPhone")
        XCTAssertNil(cameraName(make: nil, model: nil, fileName: "A001_C003.mov"))
    }

    func testOneClipCanCoverSeveralShots() {
        let clip = transcript("A", "right the servo has three wires power ground and signal okay connect the signal wire to pin fifteen")
        let match = FootageMatcher().match([clip], to: outline)[0]
        XCTAssertEqual(match.shotIDs, [21, 22])
        XCTAssertEqual(match.takes.map(\.sceneID), [2, 2])
        XCTAssertEqual(match.confidence, 1, accuracy: 0.001)
        XCTAssertEqual(match.takes[0].take.start, 1)
    }

    func testEveryTakeOfALineIsKept() {
        let clip = transcript("A", "today we build a robot arm from a pico no hang on let me try that one more time right today we build a robot arm from a pico")
        let match = FootageMatcher().match([clip], to: outline)[0]
        XCTAssertEqual(match.takes.count, 2)
        XCTAssertEqual(match.shotIDs, [11])
        XCTAssertEqual(match.takes.last?.take.start, 20)
    }

    func testATakeIsNotCutShortByASharedWordBeforeIt() {
        let clip = transcript("A", "today we build a robot arm from a pico and it costs less than a pizza to make")
        let cost = StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "S", shots: [
            Shot(id: 1, title: "a", markdownContent: "It costs less than a pizza to make."),
        ])])
        let match = FootageMatcher().match([clip], to: cost)[0]
        XCTAssertEqual(match.takes.count, 1)
        XCTAssertEqual(match.takes[0].take.start, 10)
        XCTAssertEqual(match.takes[0].take.end, 17.8, accuracy: 0.001)
        XCTAssertEqual(match.confidence, 1, accuracy: 0.001)
    }

    func testNothingIsGuessed() {
        let chat = transcript("B", "is it recording okay hang on let me move the light")
        let silent = Transcript(clipName: "C", path: "/Clips/C.mov", duration: 31, words: [])
        let matches = FootageMatcher().match([chat, silent], to: outline)
        XCTAssertTrue(matches[0].takes.isEmpty, "short lines like Okay file nothing")
        XCTAssertEqual(matches[0].confidence, 0)
        XCTAssertTrue(matches[1].takes.isEmpty)
    }

    func testTheCloserLineKeepsAStretchTwoLinesClaim() {
        let near = StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "S", shots: [
            Shot(id: 1, title: "a", markdownContent: "Connect the signal wire to pin fifteen."),
            Shot(id: 2, title: "b", markdownContent: "Connect the signal wire to pin sixteen on the board."),
        ])])
        let clip = transcript("A", "connect the signal wire to pin fifteen")
        let match = FootageMatcher().match([clip], to: near)[0]
        XCTAssertEqual(match.shotIDs, [1])
    }

    func testClipsAreFiledUnderEachSceneTheyCover() {
        let hook = transcript("A", "today we build a robot arm from a pico", recordedAt: 100)
        let both = transcript("B", "today we build a robot arm from a pico and the servo has three wires power ground and signal", recordedAt: 200)
        let broll = Transcript(clipName: "C", path: "/Clips/C.mov", duration: 31, words: [])
        let clips = FootageMatcher().match([both, broll, hook], to: outline)
        let sorted = sortFootage(clips, outline: outline)
        XCTAssertEqual(sorted.scenes[0].clips.map(\.clip.clipName), ["A", "B"], "in the order filmed")
        XCTAssertEqual(sorted.scenes[1].clips.map(\.clip.clipName), ["B"])
        XCTAssertEqual(sorted.scenes[1].clips[0].shots.map(\.id), [21])
        XCTAssertEqual(sorted.unsorted.map(\.clipName), ["C"])
        XCTAssertEqual(sorted.clipCount, 3)
        XCTAssertTrue(sorted.scenes[0].allCovered, "Okay is too short to count, and the B-roll shot has no lines")
        XCTAssertTrue(sorted.scenes[0].missingShots.isEmpty)
        XCTAssertFalse(sorted.scenes[1].allCovered)
        XCTAssertEqual(sorted.scenes[1].missingShots.map(\.id), [22, 23])
        XCTAssertEqual(sorted.missingCount, 2)
    }

    func testAClipFiledByHandSitsOnlyWhereItWasPut() {
        let both = transcript("B", "today we build a robot arm from a pico and the servo has three wires power ground and signal")
        let broll = Transcript(clipName: "C", path: "/Clips/C.mov", duration: 31, words: [])
        let clips = FootageMatcher().match([both, broll], to: outline)
        let sorted = sortFootage(clips, outline: outline, assignments: [
            "/Clips/B.mov": ClipAssignment(sceneID: 1),
            "/Clips/C.mov": ClipAssignment(sceneID: 2, shotID: 23),
        ])
        XCTAssertEqual(sorted.scenes[0].clips.map(\.clip.clipName), ["B"])
        XCTAssertTrue(sorted.scenes[0].clips[0].byHand)
        XCTAssertEqual(sorted.scenes[1].clips.map(\.clip.clipName), ["C"])
        XCTAssertEqual(sorted.scenes[1].clips[0].shots.map(\.id), [23])
        XCTAssertTrue(sorted.unsorted.isEmpty)
        XCTAssertEqual(sorted.scenes[1].missingShots.map(\.id), [22], "a shot with a clip filed under it is found")
    }

    func testAFilingForADeletedSceneNoLongerHolds() {
        let broll = Transcript(clipName: "C", path: "/Clips/C.mov", duration: 31, words: [])
        let clips = FootageMatcher().match([broll], to: outline)
        let sorted = sortFootage(clips, outline: outline, assignments: ["/Clips/C.mov": ClipAssignment(sceneID: 99)])
        XCTAssertEqual(sorted.unsorted.map(\.clipName), ["C"])
    }

    func testTheLibraryKeepsEachClipOnce() {
        var library = FootageLibrary()
        library.add(["/a.mov", "/b.mov", "/a.mov"])
        library.add(["/b.mov", "/c.mov"])
        XCTAssertEqual(library.paths, ["/a.mov", "/b.mov", "/c.mov"])
        library.assign("/a.mov", to: ClipAssignment(sceneID: 2))
        library.remove("/a.mov")
        XCTAssertEqual(library.paths, ["/b.mov", "/c.mov"])
        XCTAssertNil(library.assignments["/a.mov"])
    }

    func testNumberedTitles() {
        XCTAssertEqual(numberedTitle(of: outline.scenes[1], in: outline), "2 Wiring the servo")
    }

    func testAWholeEventAgainstALongScriptIsQuick() {
        let sentence = "the quick brown fox number %d jumps over the lazy dog near the old river bank"
        let shots = (0..<150).map { Shot(id: $0, title: "s", markdownContent: String(format: sentence, $0)) }
        let long = StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "S", shots: shots)])
        let chatter = (0..<3000).map { ["so", "the", "thing", "is", "we", "over", "dog", "and", "then", "a"][$0 % 10] }.joined(separator: " ")
        let clips = (0..<100).map { transcript("C\($0)", chatter) }
        let started = Date()
        _ = FootageMatcher().match(clips, to: long)
        XCTAssertLessThan(Date().timeIntervalSince(started), 20)
    }
}

final class TrimTests: XCTestCase {
    private func transcript(_ name: String, _ text: String, recordedAt: Double? = nil,
                            silences: [TimeSpan] = []) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: Double(words.count) + 5, words: words,
                          recordedAt: recordedAt, silences: silences)
    }

    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook", shots: [
            Shot(id: 11, title: "Hello", markdownContent: "Today we build a robot arm from a pico."),
            Shot(id: 12, title: "Why", markdownContent: "It costs less than a pizza to make."),
        ]),
    ])

    private func plan(_ records: [Transcript], choices: [String: KeeperChoice] = [:]) -> TrimPlan {
        Trimmer().plan(clips: FootageMatcher().match(records, to: outline), transcripts: records, choices: choices)
    }

    private func kinds(_ marks: [TrimMark]) -> [TrimKind] { marks.map(\.kind) }

    func testTheLastOfFourTakesIsKept() {
        let take = "today we build a robot arm from a pico"
        let chat = "no hang on let me try that one more time right"
        let clip = transcript("A", [take, chat, take, chat, "today we build a robot arm", chat, take].joined(separator: " "))
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.repeated, .offScript, .repeated, .offScript, .falseStart, .offScript, .keeper])
        XCTAssertEqual(marks.last?.span.start ?? 0, 57 - 0.25, accuracy: 0.001, "a handle before the keeper")
        XCTAssertEqual(marks.last?.shotID, 11)
    }

    func testALineRestartedInsideOneTakeKeepsItsLastRun() {
        let clip = transcript("A", "today we build a robot today we build a robot arm from a pico")
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.falseStart, .keeper])
        XCTAssertEqual(marks[0].span, TimeSpan(start: 0, end: 4.75))
        XCTAssertEqual(marks[0].shotID, 11)
        XCTAssertEqual(marks[1].span.start, 4.75, "the keeper's handle comes first")
        XCTAssertEqual(marks[1].span.end, 13.8 + 0.25, accuracy: 0.001)
    }

    func testTheKeeperIsTheLastTakeInTheWholeEvent() {
        let first = transcript("A", "today we build a robot arm from a pico", recordedAt: 100)
        let second = transcript("B", "today we build a robot arm from a pico", recordedAt: 200)
        let result = plan([second, first])
        XCTAssertEqual(kinds(result.marks(of: first.path)), [.repeated])
        XCTAssertEqual(kinds(result.marks(of: second.path)), [.keeper])
    }

    func testAChosenTakeSwapsWithTheKeeper() {
        let first = transcript("A", "today we build a robot arm from a pico", recordedAt: 100)
        let second = transcript("B", "today we build a robot arm from a pico", recordedAt: 200)
        let result = plan([first, second], choices: [lineKey(shotID: 11, lineIndex: 0): KeeperChoice(path: first.path, start: 0)])
        XCTAssertEqual(kinds(result.marks(of: first.path)), [.keeper])
        XCTAssertEqual(kinds(result.marks(of: second.path)), [.repeated])
    }

    func testAFewWordsOfTheLineBeforeATakeAreAFalseStart() {
        let clip = transcript("A", "okay here we go today we um today we build a robot arm from a pico")
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.offScript, .falseStart, .keeper])
        XCTAssertEqual(marks[1].span.start, 4)
    }

    func testARestartIsFoundPastWhereTheTakeWasCutOff() {
        let clip = transcript("A", "today we build a robot arm okay right so anyway today we build a robot arm from a")
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.falseStart, .keeper])
        XCTAssertEqual(marks[1].span.start, 10)
        XCTAssertEqual(marks[1].span.end, 17.8 + 0.25, accuracy: 0.001)
    }

    func testALineThatSaysItsOpeningTwiceIsNotSplit() {
        let twice = StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "S", shots: [
            Shot(id: 1, title: "a", markdownContent: "The servo and the servo horn come in the box."),
        ])])
        let clip = transcript("A", "the servo and the servo horn come in the box")
        let marks = Trimmer().plan(clips: FootageMatcher().match([clip], to: twice), transcripts: [clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.keeper])
    }

    func testWithNoCompleteTakeTheFullestIsKept() {
        let chat = "okay right so anyway um yes well now then hmm"
        let clip = transcript("A", "today we build a robot arm \(chat) today we build a robot arm from")
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.falseStart, .offScript, .keeper])
        XCTAssertEqual(marks[2].span.start, 16 - 0.25, accuracy: 0.001)
    }

    func testSilenceGivesWayToAKeeper() {
        let clip = transcript("A", "today we build a robot arm from a pico",
                              silences: [TimeSpan(start: 8.9, end: 13.8)])
        let marks = plan([clip]).marks(of: clip.path)
        XCTAssertEqual(kinds(marks), [.keeper, .silence])
        XCTAssertEqual(marks[0].span.end, 8.8 + 0.25, accuracy: 0.001)
        XCTAssertEqual(marks[1].span.start, 8.8 + 0.25, accuracy: 0.001)
        XCTAssertEqual(marks[1].span.end, 13.8)
        XCTAssertTrue(marks[1].kind.isRejected)
        XCTAssertFalse(TrimKind.offScript.isRejected)
    }

    func testKeeperTotals() {
        let clip = transcript("A", "today we build a robot arm from a pico and it costs less than a pizza to make")
        let result = plan([clip])
        XCTAssertEqual(kinds(result.marks(of: clip.path)), [.keeper, .keeper])
        // 0 to 8.8 with a handle after, then 10 to 17.8 with a handle each side
        XCTAssertEqual(result.keeperSeconds(), 9.05 + 8.3, accuracy: 0.001)
        XCTAssertEqual(result.keeperSeconds(in: clip.path), 9.05 + 8.3, accuracy: 0.001)
        XCTAssertEqual(result.keeperSeconds(ofShots: [12]), 8.3, accuracy: 0.001)
        XCTAssertEqual(result.keeperSeconds(in: "/nowhere.mov"), 0)
    }

    func testSubtract() {
        let left = Trimmer.subtract([TimeSpan(start: 2, end: 3), TimeSpan(start: 5, end: 9)], from: TimeSpan(start: 0, end: 6))
        XCTAssertEqual(left, [TimeSpan(start: 0, end: 2), TimeSpan(start: 3, end: 5)])
    }
}

final class FootageExportTests: XCTestCase {
    func testFCPXMLTimes() {
        XCTAssertEqual(fcpxmlSeconds("86486400/24000s") ?? 0, 3603.6, accuracy: 0.0001)
        XCTAssertEqual(fcpxmlSeconds("5s"), 5)
        XCTAssertEqual(fcpxmlSeconds("0s"), 0)
        XCTAssertNil(fcpxmlSeconds("soon"))
    }

    func testADroppedEventNamesItsClips() {
        let xml = """
        <fcpxml version="1.11"><resources>
        <format id="r1" frameDuration="100/2500s"/>
        <asset id="r2" name="A001" start="90000/2500s" duration="10s" hasVideo="1">
            <media-rep kind="original-media" src="file:///Volumes/Media/A001%20C003.mov"/>
        </asset>
        <asset id="r3" name="old" src="file:///Volumes/Media/B&amp;W.mov" start="0s"/>
        </resources>
        <event name="Robot arm &amp; shoot">
            <asset-clip ref="r2" name="A001" start="90000/2500s" duration="10s"/>
        </event></fcpxml>
        """
        let event = droppedEvent(fromFCPXML: xml)
        XCTAssertEqual(event.name, "Robot arm & shoot")
        XCTAssertEqual(event.clips.map(\.url.path), ["/Volumes/Media/A001 C003.mov", "/Volumes/Media/B&W.mov"])
        XCTAssertEqual(event.clips.map(\.sourceStart), [36, 0])
        XCTAssertNil(droppedEvent(fromFCPXML: "<fcpxml/>").name)
    }

    func testATakeIsCountedFromTheClipsTimecode() {
        let take = TakeMatch(clipName: "A", path: "/Clips/A.mov", start: 4, end: 6, score: 1)
        let xml = takeFCPXML(take, clipDuration: 60, frameRate: 25, width: 1920, height: 1080, padding: 0, sourceStart: 3600)
        XCTAssertTrue(xml.contains("start=\"9000000/2500s\" duration=\"150000/2500s\""), "the asset starts at its timecode")
        XCTAssertTrue(xml.contains("start=\"9010000/2500s\" duration=\"5000/2500s\""), "the take is counted from there")
    }

    func testMarksGoToFinalCutAsRatingsAndKeywords() {
        let record = Transcript(clipName: "A & B", path: "/Clips/A B.mov", duration: 20, words: [],
                                frameRate: 25, width: 1920, height: 1080, silences: [], sourceStart: 100)
        let clip = MarkedClip(record: record, marks: [
            TrimMark(kind: .falseStart, span: TimeSpan(start: 0, end: 4)),
            TrimMark(kind: .keeper, span: TimeSpan(start: 4, end: 10)),
            TrimMark(kind: .offScript, span: TimeSpan(start: 10, end: 14)),
            TrimMark(kind: .silence, span: TimeSpan(start: 14, end: 30)),
        ], keywords: [ClipKeyword(value: "2 Wiring <servo>", span: TimeSpan(start: 4, end: 10))], scene: "2 Wiring <servo>")
        let xml = footageFCPXML(eventName: "Shoot \"one\"", clips: [clip])
        XCTAssertTrue(xml.contains("<event name=\"Shoot &quot;one&quot;\">"))
        XCTAssertTrue(xml.contains("<format id=\"f1\" frameDuration=\"100/2500s\" width=\"1920\" height=\"1080\"/>"))
        XCTAssertTrue(xml.contains("<asset id=\"a1\" name=\"A &amp; B\" start=\"250000/2500s\" duration=\"50000/2500s\" hasVideo=\"1\" hasAudio=\"1\" format=\"f1\""))
        XCTAssertTrue(xml.contains("src=\"file:///Clips/A%20B.mov\""))
        XCTAssertTrue(xml.contains("<rating start=\"250000/2500s\" duration=\"10000/2500s\" value=\"reject\" note=\"False start\"/>"))
        XCTAssertTrue(xml.contains("<rating start=\"260000/2500s\" duration=\"15000/2500s\" value=\"favorite\"/>"))
        XCTAssertTrue(xml.contains("<rating start=\"285000/2500s\" duration=\"15000/2500s\" value=\"reject\" note=\"Silence\"/>"),
                      "a mark stops at the end of the clip")
        XCTAssertFalse(xml.contains("Off script"), "off-script talk is left for the editor")
        XCTAssertTrue(xml.contains("<keyword start=\"260000/2500s\" duration=\"15000/2500s\" value=\"2 Wiring &lt;servo&gt;\"/>"))
        XCTAssertTrue(xml.contains("<md key=\"com.apple.proapps.scene\" value=\"2 Wiring &lt;servo&gt;\"/>"))
        XCTAssertNotNil(try? XMLDocument(xmlString: xml), "well formed")
    }

    func testEachSortedClipGetsItsScenesKeyword() {
        let outline = StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Hook", shots: [Shot(id: 11, title: "Hello", markdownContent: "Today we build a robot arm from a pico.")]),
            StoryboardScene(id: 2, title: "Wiring", shots: [Shot(id: 21, title: "Pins", markdownContent: "The servo has three wires.")]),
        ])
        func record(_ name: String, _ text: String) -> Transcript {
            let words = text.split(separator: " ").enumerated().map { index, word in
                TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
            }
            return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: 30, words: words, silences: [])
        }
        let records = [record("A", "right today we build a robot arm from a pico"), record("B", ""), record("C", "")]
        let matched = FootageMatcher().match(records, to: outline)
        let assignments = ["/Clips/B.mov": ClipAssignment(sceneID: 2)]
        let sort = sortFootage(matched, outline: outline, assignments: assignments)
        let plan = Trimmer().plan(clips: matched, transcripts: records)
        let marked = markedClips(sort: sort, plan: plan, records: records, outline: outline)
        XCTAssertEqual(marked.map(\.record.clipName), ["A", "B", "C"])
        XCTAssertEqual(marked[0].keywords, [ClipKeyword(value: "1 Hook", span: TimeSpan(start: 1, end: 9.8))])
        XCTAssertEqual(marked[0].scene, "1 Hook")
        XCTAssertEqual(marked[0].marks.map(\.kind), [.keeper])
        XCTAssertEqual(marked[1].keywords, [ClipKeyword(value: "2 Wiring", span: TimeSpan(start: 0, end: 30))], "filed by hand: all of it")
        XCTAssertTrue(marked[2].keywords.isEmpty)
        XCTAssertNil(marked[2].scene)
    }

    func testChoosingAKeeperIsRemembered() throws {
        var library = FootageLibrary(paths: ["/a.mov"])
        library.keep(KeeperChoice(path: "/a.mov", start: 4), for: lineKey(shotID: 11, lineIndex: 0))
        library.eventName = "Shoot"
        let copy = try JSONDecoder().decode(FootageLibrary.self, from: JSONEncoder().encode(library))
        XCTAssertEqual(copy.keepers?["11:0"], KeeperChoice(path: "/a.mov", start: 4))
        XCTAssertEqual(copy.eventName, "Shoot")
        library.keep(nil, for: "11:0")
        XCTAssertNil(library.keepers)
        let old = try JSONDecoder().decode(FootageLibrary.self, from: Data(#"{"paths":["/a.mov"],"assignments":{}}"#.utf8))
        XCTAssertNil(old.eventName)
    }
}

final class RoughCutTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Hook", shots: [
            Shot(id: 11, title: "Hello", duration: 6, markdownContent: "Today we build a robot arm.\n\nIt costs ten pounds."),
            Shot(id: 12, title: "A note", cardType: "note"),
            Shot(id: 13, title: "Arm waves", duration: 4),
        ]),
        StoryboardScene(id: 2, title: "Wiring & pins", shots: [
            Shot(id: 21, title: "Pins", duration: 5, markdownContent: "The servo has three wires."),
            Shot(id: 22, title: "Close up", duration: 3),
        ]),
    ])

    private func record(_ name: String, duration: Double = 60, sourceStart: Double? = nil, video: Bool = true) -> Transcript {
        Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: [], frameRate: 25,
                   width: video ? 1920 : nil, height: video ? 1080 : nil, silences: [], sourceStart: sourceStart)
    }

    private func keeper(_ start: Double, _ end: Double, shot: Int, line: Int, score: Double = 1) -> TrimMark {
        TrimMark(kind: .keeper, span: TimeSpan(start: start, end: end), shotID: shot, lineIndex: line, line: "said",
                 score: score)
    }

    func testKeepersFollowTheScriptNotTheShoot() {
        // The wiring line was filmed first, and the hook's second line before its first
        let plan = TrimPlan(marks: [
            "/Clips/A.mov": [keeper(2, 6, shot: 21, line: 0), keeper(20, 24, shot: 11, line: 1),
                             TrimMark(kind: .repeated, span: TimeSpan(start: 30, end: 34), shotID: 11, lineIndex: 0)],
            "/Clips/B.mov": [keeper(5, 9, shot: 11, line: 0, score: 0.7)],
        ])
        let cut = roughCut(outline: outline, plan: plan, records: [record("A"), record("B")])
        XCTAssertEqual(cut.pieces.map(\.kind), [.take, .take, .missing, .take, .missing])
        XCTAssertEqual(cut.pieces.map(\.shotID), [11, 11, 13, 21, 22])
        XCTAssertEqual(cut.pieces.map(\.path), ["/Clips/B.mov", "/Clips/A.mov", nil, "/Clips/A.mov", nil])
        XCTAssertEqual(cut.pieces.map(\.label), ["1.1 Hello", "1.1 Hello", "1.2 Arm waves", "2.1 Pins", "2.2 Close up"],
                       "a note is not a shot")
        XCTAssertEqual(cut.pieces.map(\.chapter), ["1 Hook", nil, nil, "2 Wiring & pins", nil])
        XCTAssertEqual(cut.pieces[0].check, "Check this take: 70% of the line was heard")
        XCTAssertNil(cut.pieces[1].check)
        XCTAssertEqual(cut.pieces[2].span, TimeSpan(start: 0, end: 4), "a gap as long as the shot is planned")
        XCTAssertEqual(cut.pieces[2].check, "Missing: shot 1.2 Arm waves")
        XCTAssertEqual(cut.seconds, 4 + 4 + 4 + 4 + 3, accuracy: 0.001)
        XCTAssertEqual(cut.missingCount, 2)
        XCTAssertEqual(cut.checkCount, 1)
        XCTAssertTrue(cut.hasFootage)
    }

    func testLinesSaidInOneGoStayOneClip() {
        let plan = TrimPlan(marks: [
            "/Clips/A.mov": [keeper(2, 6, shot: 11, line: 0), keeper(6.3, 9, shot: 11, line: 1, score: 0.5)],
        ])
        let cut = roughCut(outline: outline, plan: plan, records: [record("A")])
        XCTAssertEqual(cut.pieces[0].span, TimeSpan(start: 2, end: 9))
        XCTAssertEqual(cut.pieces[0].check, "Check this take: 50% of the line was heard")
        XCTAssertEqual(cut.pieces.map(\.kind), [.take, .missing, .missing, .missing])

        // Said the other way round, or with a pause between, they are two clips
        let apart = TrimPlan(marks: [
            "/Clips/A.mov": [keeper(2, 6, shot: 11, line: 1), keeper(6.3, 9, shot: 11, line: 0),
                             keeper(20, 24, shot: 21, line: 0)],
        ])
        let second = roughCut(outline: outline, plan: apart, records: [record("A")])
        XCTAssertEqual(second.pieces.prefix(2).map(\.span), [TimeSpan(start: 6.3, end: 9), TimeSpan(start: 2, end: 6)])
    }

    func testClipsFiledByHandFillAShotOrRideOverItsWords() {
        let plan = TrimPlan(marks: ["/Clips/A.mov": [keeper(2, 6, shot: 11, line: 0)]])
        let assignments = [
            "/Clips/Wave.mov": ClipAssignment(sceneID: 1, shotID: 13),
            "/Clips/Desk.mov": ClipAssignment(sceneID: 1, shotID: 11),
            "/Clips/Scene.mov": ClipAssignment(sceneID: 2),
            "/Clips/Gone.mov": ClipAssignment(sceneID: 2, shotID: 22),
        ]
        let records = [record("A"), record("Wave", duration: 10), record("Desk", duration: 3), record("Scene")]
        let cut = roughCut(outline: outline, plan: plan, records: records, assignments: assignments)
        XCTAssertEqual(cut.pieces.map(\.kind), [.take, .filed, .missing, .missing])
        XCTAssertEqual(cut.pieces[0].overlay, RoughCutOverlay(path: "/Clips/Desk.mov", seconds: 3))
        XCTAssertEqual(cut.pieces[1].path, "/Clips/Wave.mov")
        XCTAssertEqual(cut.pieces[1].span, TimeSpan(start: 0, end: 4), "cut to the shot's planned length")
        XCTAssertNil(cut.pieces[1].check)
        XCTAssertEqual(cut.pieces[3].shotID, 22, "a clip that was never read fills nothing")
    }

    func testNothingFoundIsAllGaps() {
        let cut = roughCut(outline: outline, plan: TrimPlan(marks: [:]), records: [])
        XCTAssertEqual(cut.pieces.map(\.kind), [.missing, .missing, .missing, .missing])
        XCTAssertFalse(cut.hasFootage)
        XCTAssertEqual(cut.seconds, 18, accuracy: 0.001)
    }

    func testTheRoughCutIsAFinalCutProject() throws {
        let plan = TrimPlan(marks: [
            "/Clips/A B.mov": [keeper(4, 10, shot: 11, line: 0, score: 0.6)],
            "/Clips/Sound.mov": [keeper(1, 3, shot: 21, line: 0)],
        ])
        let records = [record("A B", sourceStart: 100), record("Desk", duration: 3), record("Sound", video: false)]
        let assignments = ["/Clips/Desk.mov": ClipAssignment(sceneID: 1, shotID: 11)]
        let cut = roughCut(outline: outline, plan: plan, records: records, assignments: assignments)
        let xml = roughCutFCPXML(name: "Arm \"rough\" cut", eventName: "Shoot & tell", cut: cut, records: records)
        XCTAssertTrue(xml.contains("<event name=\"Shoot &amp; tell\">"))
        XCTAssertTrue(xml.contains("<project name=\"Arm &quot;rough&quot; cut\">"))
        XCTAssertTrue(xml.contains("<format id=\"f1\" frameDuration=\"100/2500s\" width=\"1920\" height=\"1080\"/>"))
        XCTAssertFalse(xml.contains("id=\"f2\""), "clips the size of the timeline share its format")
        // 6 + 4 + 2 + 3 seconds
        XCTAssertTrue(xml.contains("<sequence format=\"f1\" duration=\"37500/2500s\" tcStart=\"0s\""))
        XCTAssertTrue(xml.contains("<asset id=\"a1\" name=\"A B\" start=\"250000/2500s\" duration=\"150000/2500s\" hasVideo=\"1\""))
        XCTAssertTrue(xml.contains("src=\"file:///Clips/A%20B.mov\""))
        XCTAssertTrue(xml.contains("<asset-clip ref=\"a1\" name=\"1.1 Hello\" offset=\"0s\" start=\"260000/2500s\" duration=\"15000/2500s\" format=\"f1\" tcFormat=\"NDF\">"),
                      "the take, counted from the clip's timecode")
        XCTAssertTrue(xml.contains("<note>FilmColab shot 11</note>"))
        XCTAssertTrue(xml.contains("<asset-clip ref=\"a2\" lane=\"1\" name=\"Desk\" offset=\"260000/2500s\" start=\"0s\" duration=\"7500/2500s\" format=\"f1\" tcFormat=\"NDF\"/>"),
                      "B-roll rides above from the take's first frame")
        XCTAssertTrue(xml.contains("<chapter-marker start=\"260000/2500s\" duration=\"100/2500s\" value=\"1 Hook\" posterOffset=\"0s\"/>"))
        XCTAssertTrue(xml.contains("<marker start=\"260000/2500s\" duration=\"100/2500s\" value=\"Check this take: 60% of the line was heard\" completed=\"0\"/>"))
        XCTAssertTrue(xml.contains("<gap name=\"Missing: shot 1.2 Arm waves\" offset=\"15000/2500s\" start=\"0s\" duration=\"10000/2500s\">"))
        XCTAssertTrue(xml.contains("<marker start=\"0s\" duration=\"100/2500s\" value=\"Missing: shot 1.2 Arm waves\" completed=\"0\"/>"))
        XCTAssertTrue(xml.contains("<asset id=\"a3\" name=\"Sound\" start=\"0s\" duration=\"150000/2500s\" hasVideo=\"0\" hasAudio=\"1\" audioSources"))
        XCTAssertTrue(xml.contains("<asset-clip ref=\"a3\" name=\"2.1 Pins\" offset=\"25000/2500s\" start=\"2500/2500s\" duration=\"5000/2500s\" tcFormat=\"NDF\">"))
        XCTAssertTrue(xml.contains("value=\"2 Wiring &amp; pins\""))
        let document = try XMLDocument(xmlString: xml)
        XCTAssertEqual(try document.nodes(forXPath: "//spine/*").count, 4)
        // Final Cut wants the note first, then connected clips, then markers
        let first = try XCTUnwrap(document.nodes(forXPath: "//spine/asset-clip[1]/*") as? [XMLElement])
        XCTAssertEqual(first.map { $0.name ?? "" }, ["note", "asset-clip", "chapter-marker", "marker"])
    }

    func testTheTrimmerScoresItsKeepers() {
        let outline = StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Hook", shots: [Shot(id: 11, title: "Hello", markdownContent: "Today we build a robot arm from a pico.")]),
        ])
        let words = "right today we build a robot arm from a pico".split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
        }
        let records = [Transcript(clipName: "A", path: "/Clips/A.mov", duration: 30, words: words, silences: [])]
        let plan = Trimmer().plan(clips: FootageMatcher().match(records, to: outline), transcripts: records)
        let kept = plan.marks(of: "/Clips/A.mov").first { $0.kind == .keeper }
        XCTAssertEqual(kept?.score ?? 0, 1, accuracy: 0.001)
        let cut = roughCut(outline: outline, plan: plan, records: records)
        XCTAssertEqual(cut.pieces.map(\.kind), [.take])
        XCTAssertNil(cut.pieces.first?.check)
    }
}

final class AngleTests: XCTestCase {
    private let script = "today we build a robot arm from a pico and three small servos that cost ten pounds in total so grab your soldering iron and follow along"

    /// A clip that hears `text`, one word a second from `from`.
    private func record(_ name: String, _ text: String, from: Double = 0, duration: Double = 60, camera: String? = nil,
                        recordedAt: Double? = nil, picture: Bool = true) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: from + Double(index), end: from + Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: duration, words: words, frameRate: 25,
                          width: picture ? 1920 : nil, height: picture ? 1080 : nil, recordedAt: recordedAt,
                          camera: camera, silences: [])
    }

    func testEachCameraHasItsAngle() {
        XCTAssertEqual(cameraRole(camera: "Insta360 X4", fileName: "a.mp4", hasPicture: true), .insta360)
        XCTAssertEqual(cameraRole(camera: nil, fileName: "VID_20261215_101010_00_001.insv", hasPicture: true), .insta360)
        XCTAssertEqual(cameraRole(camera: "iPhone 16 Pro", fileName: "IMG_0001.MOV", hasPicture: true), .phone)
        XCTAssertEqual(cameraRole(camera: nil, fileName: "IMG_0001.MOV", hasPicture: true), .phone)
        XCTAssertEqual(cameraRole(camera: "Sony ILCE-7M4", fileName: "C0001.MP4", hasPicture: true), .main)
        XCTAssertEqual(cameraRole(camera: nil, fileName: "C0001.MP4", hasPicture: true), .main)
        XCTAssertEqual(cameraRole(camera: nil, fileName: "ZOOM0001.WAV", hasPicture: false), .sound)
        XCTAssertEqual(CameraRole.allCases.map(\.defaultName), ["Main", "Sound", "iPhone", "Insta360"])
    }

    func testTheSameWordsTheSameTimeApartAreOneMoment() {
        let main = record("Main", script, from: 10, camera: "Sony ILCE-7M4")
        // The phone started 4.3 seconds after the main camera, and misheard a word
        let phone = record("Phone", script.replacingOccurrences(of: "servos", with: "service"), from: 5.7, camera: "iPhone 16 Pro")
        let finder = AngleFinder()
        XCTAssertEqual(finder.lag(from: main, to: phone) ?? 0, 4.3, accuracy: 0.05)
        XCTAssertEqual(finder.lag(from: phone, to: main) ?? 0, -4.3, accuracy: 0.05)
        let other = record("Other", "here is a completely different thing that nobody has said in any of the other clips at all", camera: "Insta360 X4")
        XCTAssertNil(finder.lag(from: main, to: other))

        let groups = finder.groups([other, phone, main])
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].members.map(\.clipName), ["Main", "Phone"], "the main camera leads")
        XCTAssertEqual(groups[0].members.map(\.role), [.main, .phone])
        XCTAssertEqual(groups[0].members[0].start, 0, accuracy: 0.001)
        XCTAssertEqual(groups[0].members[1].start, 4.3, accuracy: 0.05)
        XCTAssertTrue(groups[0].isLead("/Clips/Main.mov"))
        XCTAssertFalse(groups[0].isLead("/Clips/Phone.mov"))
    }

    func testOneCameraIsNeverTwoAngles() {
        // Two takes of the same words on the same camera are takes, not angles
        let first = record("A", script, camera: "Sony ILCE-7M4")
        let second = record("B", script, from: 3, camera: "Sony ILCE-7M4")
        XCTAssertTrue(AngleFinder().groups([first, second]).isEmpty)
        XCTAssertTrue(AngleFinder().groups([first]).isEmpty)
    }

    func testASilentAngleIsGroupedByTheClock() {
        let main = record("Main", script, duration: 60, camera: "Sony ILCE-7M4", recordedAt: 1000)
        let overhead = record("Top", "", duration: 40, camera: "Insta360 X4", recordedAt: 1010)
        let later = record("Later", "", duration: 40, camera: "iPhone 16 Pro", recordedAt: 1055)
        let sound = record("Zoom", script, from: 2, picture: false)
        let groups = AngleFinder().groups([main, overhead, later, sound])
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].members.map(\.clipName), ["Main", "Zoom", "Top"], "barely overlapping is not an angle")
        XCTAssertEqual(groups[0].members.map(\.start), [2, 0, 12])
    }

    func testTheLeadCamerasMarksAreSharedWithEveryAngle() {
        let outline = StoryboardOutline(scenes: [
            StoryboardScene(id: 1, title: "Hook", shots: [Shot(id: 11, title: "Hello", markdownContent: script)]),
        ])
        let main = record("Main", script, from: 10, camera: "Sony ILCE-7M4")
        let phone = record("Phone", script, from: 5.7, camera: "iPhone 16 Pro")
        let records = [main, phone]
        let matched = FootageMatcher().match(records, to: outline)
        XCTAssertEqual(matched.map(\.takes.count), [1, 1])

        // Without groups the line said once is a keeper on one clip and a repeat on the other
        let apart = Trimmer().plan(clips: matched, transcripts: records)
        XCTAssertEqual(Set(records.flatMap { apart.marks(of: $0.path) }.map(\.kind)), [.keeper, .repeated])

        let groups = AngleFinder().groups(records)
        let shared = shareTakes(matched, groups: groups)
        XCTAssertEqual(shared.forTrim.map(\.takes.count), [1, 0], "only the main camera's take is judged")
        XCTAssertEqual(shared.forSort.map(\.takes.count), [1, 1], "the phone is still filed under the scene")
        let phoneTake = shared.forSort[1].takes[0].take
        XCTAssertEqual(phoneTake.path, "/Clips/Phone.mov")
        XCTAssertEqual(phoneTake.start, matched[0].takes[0].take.start - 4.3, accuracy: 0.05)

        let plan = shareMarks(Trimmer().plan(clips: shared.forTrim, transcripts: records), groups: groups)
        let mainKeeper = plan.marks(of: main.path).first { $0.kind == .keeper }
        let phoneKeeper = plan.marks(of: phone.path).first { $0.kind == .keeper }
        XCTAssertNotNil(mainKeeper)
        XCTAssertNil(mainKeeper?.fromAngle)
        XCTAssertEqual(phoneKeeper?.fromAngle, main.path)
        XCTAssertEqual(phoneKeeper?.span.start ?? 0, (mainKeeper?.span.start ?? 0) - 4.3, accuracy: 0.05)
        XCTAssertFalse(plan.marks(of: phone.path).contains { $0.kind == .repeated })
        XCTAssertEqual(plan.keeperSeconds(), mainKeeper?.span.length ?? 0, accuracy: 0.001, "kept once, not twice")
        XCTAssertGreaterThan(plan.keeperSeconds(in: phone.path), 0)
        XCTAssertEqual(roughCut(outline: outline, plan: plan, records: records).pieces.map(\.path), [main.path])
    }

    func testAnAngleKeepsItsOwnMarksWhereTheLeadWasNotRecording() {
        let group = AngleGroup(members: [
            AngleMember(path: "/m.mov", clipName: "m", role: .main, start: 10, duration: 20),
            AngleMember(path: "/p.mov", clipName: "p", role: .phone, start: 0, duration: 60),
        ])
        let plan = TrimPlan(marks: [
            "/m.mov": [TrimMark(kind: .keeper, span: TimeSpan(start: 2, end: 8), shotID: 1, lineIndex: 0),
                       TrimMark(kind: .silence, span: TimeSpan(start: 19.9, end: 20))],
            "/p.mov": [TrimMark(kind: .silence, span: TimeSpan(start: 5, end: 12)),
                       TrimMark(kind: .keeper, span: TimeSpan(start: 40, end: 45), shotID: 2, lineIndex: 0)],
        ])
        let marks = shareMarks(plan, groups: [group]).marks(of: "/p.mov")
        XCTAssertEqual(marks.map(\.kind), [.silence, .keeper, .keeper])
        XCTAssertEqual(marks.map(\.span), [TimeSpan(start: 5, end: 10), TimeSpan(start: 12, end: 18), TimeSpan(start: 40, end: 45)])
        XCTAssertEqual(marks.map(\.fromAngle), [nil, "/m.mov", nil])
    }
}

final class SuggestTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Problems", shots: [
            Shot(id: 11, title: "Talking head", markdownContent: "// Loop timing: the control loop ran slow\nThe duck kept falling over."),
        ]),
        StoryboardScene(id: 2, title: "Getting the wiring right", shots: [
            Shot(id: 21, title: "Desk", cameraDirection: "Overhead", markdownContent: "// A loose knee cable: two servos were timing out\n! reseating the cable"),
        ]),
        StoryboardScene(id: 3, title: "Outro", shots: [Shot(id: 31, title: "Screen recording")]),
    ])

    private func record(_ name: String, _ text: String) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: 60, words: words, silences: [])
    }

    func testAClipIsSuggestedForTheSceneItTalksAbout() {
        let records = [
            record("A", "so the cable on the left knee was loose and both servos dropped out, the cable again"),
            record("B", "hello and welcome to the workshop"),
            record("C", ""),
            record("D", "the timing of the knee"),
        ]
        let found = suggestScenes(for: records, outline: outline)
        XCTAssertEqual(found["/Clips/A.mov"]?.sceneID, 2)
        XCTAssertEqual(found["/Clips/A.mov"]?.words.first, "cable", "the word said most comes first")
        XCTAssertEqual(Set(found["/Clips/A.mov"]?.words ?? []), ["cable", "knee", "loose", "servos"])
        XCTAssertNil(found["/Clips/B.mov"], "nothing of any scene")
        XCTAssertNil(found["/Clips/C.mov"])
        XCTAssertNil(found["/Clips/D.mov"], "one word of a scene, and one shared by two, is not enough")
    }

    func testTheScriptsSpokenWordsAreCounted() {
        XCTAssertEqual(spokenWordCount(of: outline), 5, "notes and directions are not said")
    }

    func testAdviceSaysWhyNothingWasFiled() {
        let talk = Array(repeating: "we tried lots of different things today", count: 20).joined(separator: " ")
        let chatty = [record("A", talk), record("B", talk)]
        let unsorted = sortFootage(FootageMatcher().match(chatty, to: outline), outline: outline)
        XCTAssertEqual(footageAdvice(sort: unsorted, records: chatty, outline: outline),
                       .thinScript(scriptWords: 5, heardWords: 280))

        let silent = [record("A", ""), record("B", "")]
        let quiet = sortFootage(FootageMatcher().match(silent, to: outline), outline: outline)
        XCTAssertEqual(footageAdvice(sort: quiet, records: silent, outline: outline), .noSpeech)

        let short = [record("A", "something else entirely was said here")]
        let other = sortFootage(FootageMatcher().match(short, to: outline), outline: outline)
        XCTAssertEqual(footageAdvice(sort: other, records: short, outline: outline),
                       .noMatch(scriptWords: 5, heardWords: 6))

        let said = [record("A", "the duck kept falling over")]
        let filed = sortFootage(FootageMatcher().match(said, to: outline), outline: outline)
        XCTAssertEqual(footageAdvice(sort: filed, records: said, outline: outline), FootageAdvice.none)
        XCTAssertEqual(footageAdvice(sort: sortFootage([], outline: outline), records: [], outline: outline), FootageAdvice.none)
    }
}

final class BeatTests: XCTestCase {
    private let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Opening", shots: [Shot(id: 11, title: "Hello", markdownContent: "Today we build a robot arm from a pico.")],
                        beats: ["Hook", "Open loop"]),
        StoryboardScene(id: 2, title: "Why", shots: [Shot(id: 21, title: "Desk", markdownContent: "Most arm kits cost over a hundred pounds.")],
                        beats: ["Stakes"]),
        StoryboardScene(id: 3, title: "Wiring", shots: [Shot(id: 31, title: "Overhead")], beats: ["Setback"]),
        StoryboardScene(id: 4, title: "Chat", shots: [Shot(id: 41, title: "Talk")]),
        StoryboardScene(id: 5, title: "Outro", shots: [Shot(id: 51, title: "Wave")], beats: ["Payoff"]),
    ])

    private func record(_ name: String, _ text: String) -> Transcript {
        let words = text.split(separator: " ").enumerated().map { index, word in
            TranscriptWord(text: String(word), start: Double(index), end: Double(index) + 0.8)
        }
        return Transcript(clipName: name, path: "/Clips/\(name).mov", duration: 30, words: words, silences: [])
    }

    func testEachBeatKnowsItsFootage() {
        let records = [record("A", "today we build a robot arm from a pico"), record("B", ""), record("C", "")]
        let matched = FootageMatcher().match(records, to: outline)
        let assignments = ["/Clips/B.mov": ClipAssignment(sceneID: 2), "/Clips/C.mov": ClipAssignment(sceneID: 3)]
        let sort = sortFootage(matched, outline: outline, assignments: assignments)
        let plan = Trimmer().plan(clips: matched, transcripts: records)
        let beats = beatStatuses(sort: sort, plan: plan)
        XCTAssertEqual(beats.map(\.name), ["Hook", "Open loop", "Stakes", "Setback", "Payoff"])
        XCTAssertEqual(beats.map(\.footage), [.kept, .kept, .unkept, .kept, .none],
                       "a clip filed under a scene with lines keeps nothing; under a silent scene it is the footage")
        XCTAssertEqual(beats.map(\.clipCount), [1, 1, 1, 1, 0])
        XCTAssertGreaterThan(beats[0].keeperSeconds, 5)
        XCTAssertEqual(beats[3].keeperSeconds, 0)
        XCTAssertEqual(beatsSummary(beats), "4 of 5 beats have footage")
        XCTAssertEqual(missingBeatsLine(beats),
                       "Nothing filmed for Payoff yet. Without Payoff the video has no ending: film it, or file a clip under it.")
    }

    func testTheMissingLineSaysWhatTheStoryNeeds() {
        func beat(_ name: String, _ footage: BeatFootage) -> BeatStatus {
            BeatStatus(name: name, sceneID: name.count, clipCount: footage == .none ? 0 : 2, keeperSeconds: 0, footage: footage)
        }
        XCTAssertEqual(missingBeatsLine([beat("Hook", .none), beat("Stakes", .none), beat("Setback", .none), beat("Payoff", .kept)]),
                       "Nothing filmed for Hook, Stakes or Setback yet. Film them, or file a clip under their scenes.")
        XCTAssertEqual(missingBeatsLine([beat("Hook", .none), beat("Payoff", .kept)]),
                       "Nothing filmed for Hook yet. Film it, or file a clip under its scene.")
        XCTAssertEqual(missingBeatsLine([beat("Hook", .unkept), beat("Stakes", .unkept), beat("Payoff", .kept)]),
                       "Hook and Stakes have clips but no take of the lines to keep yet.")
        XCTAssertNil(missingBeatsLine([beat("Hook", .kept)]))
        XCTAssertNil(missingBeatsLine([]))
        XCTAssertEqual(beatsSummary([beat("Hook", .kept), beat("Payoff", .unkept)]), "All 2 beats have footage")
        XCTAssertEqual(beatsSummary([beat("Hook", .kept)]), "The beat has footage")
        XCTAssertTrue(beatStatuses(sort: sortFootage([], outline: StoryboardOutline(scenes: [StoryboardScene(id: 1, title: "A")])), plan: nil).isEmpty)
    }

    func testScenesDecodeWithOrWithoutBeats() throws {
        let json = #"{"scenes":[{"id":1,"title":"A","position":0,"shots":[],"beats":["Hook"]},{"id":2,"title":"B","position":1,"shots":[]}]}"#
        let decoded = try JSONDecoder().decode(StoryboardOutline.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.scenes.map(\.beats), [["Hook"], nil])
    }

    func testTheRoughCutMarksEachBeat() {
        let records = [record("A", "today we build a robot arm from a pico")]
        let plan = Trimmer().plan(clips: FootageMatcher().match(records, to: outline), transcripts: records)
        let cut = roughCut(outline: outline, plan: plan, records: records)
        let xml = roughCutFCPXML(name: "Cut", eventName: "Shoot", cut: cut, records: records,
                                 beats: [1: ["Hook", "Open <loop>"], 5: ["Payoff"]])
        XCTAssertTrue(xml.contains("value=\"Beat: Hook\"/>"))
        XCTAssertTrue(xml.contains("value=\"Beat: Open &lt;loop&gt;\"/>"))
        XCTAssertTrue(xml.contains("<marker start=\"0s\" duration=\"100/2500s\" value=\"Beat: Payoff\"/>"), "on the gap of a scene with no footage")
        XCTAssertEqual(xml.components(separatedBy: "value=\"Beat: ").count - 1, 3)
        XCTAssertNotNil(try? XMLDocument(xmlString: xml))
    }

    // The simple shot list in the Shots tab

    func testShotListCodesTypesCastAndTitles() throws {
        let json = #"""
        {"scenes":[
          {"id":1,"title":"Intro","position":0,"shots":[
            {"id":10,"title":"TALKING HEAD","position":0,"duration":9,"camera_direction":"TALKING HEAD",
             "markdown_content":"@KEV\nHello, today we build a robot arm from a pico and some servos.",
             "card_type":"shot","shot_kind_label":"Talking head","speakers":["Kev","Mara"]},
            {"id":11,"title":"Check the wiring","position":1,"card_type":"note"}]},
          {"id":2,"title":"Build","position":1,"shots":[
            {"id":20,"title":"Servo","position":0,"camera_direction":"ROBOT DEMO","card_type":"shot"}]}]}
        """#
        let outline = try JSONDecoder().decode(StoryboardOutline.self, from: Data(json.utf8))
        XCTAssertEqual(outline.shotCodes, [10: "1.1", 11: "1.2", 20: "2.1"])
        let shots = outline.scenes.flatMap(\.shots)
        XCTAssertEqual(shots.map(\.typeLabel), ["Talking head", "Note", "Shot"])
        XCTAssertEqual(shots.map(\.cast), ["Kev, Mara", nil, nil])
        XCTAssertEqual(shots.map(\.listTitle), ["Hello, today we build a robot arm from\u{2026}", "Check the wiring", "Servo"])
        XCTAssertEqual(shots.map(\.seconds), [9, 0, defaultShotSeconds])
    }

    func testAnUntitledShotWithNoWordsKeepsItsTitle() {
        XCTAssertEqual(Shot(id: 1, title: "WIDE", cameraDirection: "WIDE", markdownContent: "@KEV\n").listTitle, "WIDE")
        XCTAssertEqual(Shot(id: 2, title: "", markdownContent: "").listTitle, "Untitled shot")
        XCTAssertEqual(Shot(id: 3, title: "Hi", shotKindLabel: " ", speakers: []).typeLabel, "Shot")
        XCTAssertNil(Shot(id: 3, title: "Hi", speakers: [""]).cast)
    }
}


final class ClipGuessTests: XCTestCase {
    let outline = StoryboardOutline(scenes: [
        StoryboardScene(id: 1, title: "Intro", shots: [Shot(id: 10, title: "Hello")]),
        StoryboardScene(id: 2, title: "Legs", shots: [Shot(id: 20, title: "Fit the servo"),
                                                      Shot(id: 21, title: "Range test")]),
    ])

    func silent(_ name: String) -> ClipMatch {
        ClipMatch(path: "/Clips/\(name)", clipName: name, duration: 30)
    }

    func testReadsShotNumbersInClipNames() {
        let cases: [(String, ShotCode?)] = [
            ("3.2", ShotCode(scene: 3, shot: 2)), ("3-2.mov", ShotCode(scene: 3, shot: 2)),
            ("S3-2", ShotCode(scene: 3, shot: 2)), ("S03_02", ShotCode(scene: 3, shot: 2)),
            ("Sc3 Sh2", ShotCode(scene: 3, shot: 2)), ("Scene 3 Shot 2", ShotCode(scene: 3, shot: 2)),
            ("s3 shot 2 take 3.mov", ShotCode(scene: 3, shot: 2)), ("Wiring 3.2 take 4", ShotCode(scene: 3, shot: 2)),
            ("clip 3.2.MP4", ShotCode(scene: 3, shot: 2)),
            ("S3", ShotCode(scene: 3)), ("Scene 3", ShotCode(scene: 3)), ("Scene_03", ShotCode(scene: 3)),
            ("C0012.MP4", nil), ("GX010034.MP4", nil), ("IMG_1234.MOV", nil), ("DSC_0012", nil),
            ("VID_20251215_123456_00_012.insv", nil), ("2026-12-18 build", nil), ("Kev's 3 cameras", nil),
            ("S1E2", nil), ("1.2.3", nil), ("A001_12151230_C001", nil), ("Open Duck Episode 5", nil),
            ("S0-0", nil),
        ]
        for (name, expected) in cases {
            XCTAssertEqual(shotCode(inClipName: name), expected, name)
        }
        XCTAssertEqual(ShotCode(scene: 3, shot: 2).text, "3.2")
        XCTAssertEqual(ShotCode(scene: 3).text, "3")
    }

    func testAShotNumberPlacesAClipInThisProject() {
        XCTAssertEqual(assignment(for: ShotCode(scene: 2, shot: 2), in: outline), ClipAssignment(sceneID: 2, shotID: 21))
        XCTAssertEqual(assignment(for: ShotCode(scene: 2, shot: 9), in: outline), ClipAssignment(sceneID: 2))
        XCTAssertEqual(assignment(for: ShotCode(scene: 1), in: outline), ClipAssignment(sceneID: 1))
        XCTAssertNil(assignment(for: ShotCode(scene: 3, shot: 1), in: outline))
        XCTAssertEqual(shotCodes(of: outline), [10: "1.1", 20: "2.1", 21: "2.2"])
    }

    func testNamesComeBeforeStanleyAndSureGuessesOnly() {
        let clips = [silent("S2-1.mov"), silent("C0001.MP4"), silent("C0002.MP4"), silent("C0003.MP4")]
        let briefs: [String: ClipBrief] = [
            "/Clips/S2-1.mov": ClipBrief(summary: "Intro", sceneID: 1, confidence: 0.9),
            "/Clips/C0001.MP4": ClipBrief(summary: "Range test", sceneID: 2, shotID: 21, confidence: 0.8),
            "/Clips/C0002.MP4": ClipBrief(summary: "Not sure", sceneID: 1, confidence: 0.3),
            "/Clips/C0003.MP4": ClipBrief(summary: "Wrong shot", sceneID: 1, shotID: 21, confidence: 0.7),
        ]
        let guesses = clipGuesses(clips, outline: outline, briefs: briefs)
        XCTAssertEqual(guesses["/Clips/S2-1.mov"], ClipGuess(assignment: ClipAssignment(sceneID: 2, shotID: 20), source: .name))
        XCTAssertEqual(guesses["/Clips/C0001.MP4"], ClipGuess(assignment: ClipAssignment(sceneID: 2, shotID: 21), source: .stanley))
        XCTAssertNil(guesses["/Clips/C0002.MP4"], "an unsure guess stays a suggestion")
        XCTAssertEqual(guesses["/Clips/C0003.MP4"]?.assignment, ClipAssignment(sceneID: 1), "a shot from another scene is dropped")
    }

    func testGuessesFileClipsButHandsAndWordsWin() {
        let clips = [silent("S2-1.mov"), silent("C0001.MP4"), silent("C0002.MP4"), silent("C0009.MP4")]
        let guesses = clipGuesses(clips, outline: outline, briefs: [
            "/Clips/C0001.MP4": ClipBrief(summary: "Hello", sceneID: 1, confidence: 0.8),
            "/Clips/C0002.MP4": ClipBrief(summary: "Legs", sceneID: 2, confidence: 0.8),
        ])
        let sorted = sortFootage(clips, outline: outline,
                                 assignments: ["/Clips/C0002.MP4": ClipAssignment(sceneID: 1)], guesses: guesses)
        XCTAssertEqual(sorted.scenes[0].clips.map(\.clip.clipName), ["C0001.MP4", "C0002.MP4"])
        XCTAssertEqual(sorted.scenes[0].clips.map(\.guessedBy), [.stanley, nil])
        XCTAssertTrue(sorted.scenes[0].clips[1].byHand)
        XCTAssertEqual(sorted.scenes[1].clips.map(\.clip.clipName), ["S2-1.mov"])
        XCTAssertEqual(sorted.scenes[1].clips[0].guessedBy, .name)
        XCTAssertEqual(sorted.scenes[1].clips[0].shots.map(\.id), [20])
        XCTAssertEqual(sorted.unsorted.map(\.clipName), ["C0009.MP4"])
    }

    func testTheLibraryKeepsBriefs() throws {
        var library = FootageLibrary(paths: ["/a", "/b"])
        library.keep(briefs: ["/a": ClipBrief(summary: "One"), "/b": ClipBrief(summary: "Two")])
        library.keep(briefs: ["/a": ClipBrief(summary: "One again")])
        library.keep(briefs: [:])
        XCTAssertEqual(library.briefs?["/a"]?.summary, "One again")
        library.remove("/b")
        XCTAssertNil(library.briefs?["/b"])
        let saved = try JSONDecoder().decode(FootageLibrary.self, from: JSONEncoder().encode(library))
        XCTAssertEqual(saved, library)
        let old = try JSONDecoder().decode(FootageLibrary.self, from: Data(#"{"paths":["/a"],"assignments":{}}"#.utf8))
        XCTAssertNil(old.briefs, "a library saved before briefs still opens")
    }

    func testClipsAreTrimmedAndBatchedForTheBrief() {
        let words = (0..<3000).map { TranscriptWord(text: "word\($0)", start: Double($0), end: Double($0) + 0.5) }
        let long = Transcript(clipName: "Long", path: "/Clips/Long.mov", duration: 3000, words: words)
        let sent = ClipForBrief.from(long)
        XCTAssertLessThanOrEqual(sent.transcript.count, ClipForBrief.maxTranscript)
        XCTAssertTrue(sent.transcript.hasPrefix("word0 word1"))
        XCTAssertTrue(sent.transcript.hasSuffix("word2999"))
        XCTAssertTrue(sent.transcript.contains(" … "))
        XCTAssertEqual(sent.key, "/Clips/Long.mov")
        let many = (0..<45).map { ClipForBrief(key: "\($0)", name: "", seconds: 1, transcript: "") }
        XCTAssertEqual(briefBatches(many).map(\.count), [20, 20, 5])
        XCTAssertTrue(briefBatches([]).isEmpty)
    }

    func testAsksTheServerForABrief() async throws {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/brief"] = (200, """
        {"clips":[{"key":"/Clips/A.mov","summary":"Fits the servo","scene_id":2,"shot_id":20,"confidence":0.85,"reason":"servo"},
                  {"key":"/Clips/B.mov","summary":"No speech","scene_id":null,"shot_id":null,"confidence":0,"reason":""}],
         "model_label":"Claude Haiku","cost_microdollars":1200}
        """)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        let reply = try await client.footageBrief(storyboardID: 7, clips: [
            ClipForBrief(key: "/Clips/A.mov", name: "A", seconds: 12, transcript: "the servo"),
        ])
        XCTAssertEqual(reply.clips.map(\.brief), [
            ClipBrief(summary: "Fits the servo", sceneID: 2, shotID: 20, confidence: 0.85, reason: "servo"),
            ClipBrief(summary: "No speech", confidence: 0),
        ])
        XCTAssertEqual(reply.costMicrodollars, 1200)
        let request = try XCTUnwrap(stub.requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        let body = try XCTUnwrap(request.httpBody)
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: [[String: Any]]])
        XCTAssertEqual(sent["clips"]?.first?["transcript"] as? String, "the servo")
    }

    func testSaysWhyTheServerRefused() async {
        let stub = StubTransport()
        stub.responses["/api/storyboards/7/footage/brief"] = (409, #"{"detail":"Connect an AI on your profile to use Stanley."}"#)
        let client = FilmColabClient(baseURL: URL(string: "https://filmcolab.test")!, token: "fc_x", transport: stub)
        do {
            _ = try await client.footageBrief(storyboardID: 7, clips: [ClipForBrief(key: "a", name: "", seconds: 1, transcript: "")])
            XCTFail("should throw")
        } catch {
            XCTAssertEqual(error as? FilmColabError, .said("Connect an AI on your profile to use Stanley."))
            XCTAssertEqual((error as? LocalizedError)?.errorDescription, "Connect an AI on your profile to use Stanley.")
        }
    }

    func testSummariesGoToFinalCutAsNotes() {
        let record = Transcript(clipName: "C0001", path: "/Clips/C0001.mov", duration: 10, words: [])
        let clip = ClipMatch(path: record.path, clipName: record.clipName, duration: 10)
        let guesses = clipGuesses([clip], outline: outline,
                                  briefs: [record.path: ClipBrief(summary: "Fits the servo & tests it", sceneID: 2, confidence: 0.9)])
        let sorted = sortFootage([clip], outline: outline, guesses: guesses)
        let marked = markedClips(sort: sorted, plan: nil, records: [record], outline: outline,
                                 notes: [record.path: "Fits the servo & tests it"])
        XCTAssertEqual(marked.first?.note, "Fits the servo & tests it")
        XCTAssertEqual(marked.first?.keywords.first?.value, "2 Legs")
        let xml = footageFCPXML(eventName: "E", clips: marked)
        XCTAssertTrue(xml.contains("<note>Fits the servo &amp; tests it</note>"))
        let noteAt = xml.range(of: "<note>")!.lowerBound
        let keywordAt = xml.range(of: "<keyword")!.lowerBound
        XCTAssertLessThan(noteAt, keywordAt, "a note comes first inside the clip")
    }
}
