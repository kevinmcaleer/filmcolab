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
