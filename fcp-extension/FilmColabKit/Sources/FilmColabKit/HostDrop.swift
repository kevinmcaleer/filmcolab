import Foundation

/// Something the Script tab's page hands the panel to drag onto the Final Cut
/// timeline. A web page can't start a drag that Final Cut accepts, so the
/// page posts a message and the panel shows a tile to drag from (issue #384).
public enum HostDrop: Equatable, Sendable {
    /// The open notes at the playhead, as an FCPXML project of to-do markers
    case markers(name: String, count: Int, fcpxml: String)

    /// Reads a `filmcolab` message from the page; nil for other messages.
    public init?(type: String, body: [String: Any]) {
        switch type {
        case "markers":
            guard let fcpxml = body["fcpxml"] as? String, !fcpxml.isEmpty else { return nil }
            let name = (body["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "FilmColab notes.fcpxml"
            let count = (body["count"] as? NSNumber)?.intValue ?? 0
            self = .markers(name: name, count: max(0, count), fcpxml: fcpxml)
        default:
            return nil
        }
    }

    public var heading: String {
        switch self {
        case .markers(_, let count, _):
            return count > 0 ? "Drag \(countOf(count, "note")) to the timeline" : "Drag the notes to the timeline"
        }
    }

    public var detail: String {
        switch self {
        case .markers:
            return "Drop at the start of the edit. They become to-do markers."
        }
    }

    /// The name Final Cut sees, without the extension
    public var dragName: String {
        switch self {
        case .markers(let name, _, _):
            return name.hasSuffix(".fcpxml") ? String(name.dropLast(".fcpxml".count)) : name
        }
    }

    /// The FCPXML when the page already sent it
    public var fcpxmlData: Data? {
        switch self {
        case .markers(_, _, let fcpxml):
            return Data(fcpxml.utf8)
        }
    }
}
