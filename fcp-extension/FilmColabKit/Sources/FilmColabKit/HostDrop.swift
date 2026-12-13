import Foundation

/// Something the Script tab's page hands the panel to drag onto the Final Cut
/// timeline. A web page can't start a drag that Final Cut accepts, so the
/// page posts a message and the panel shows a tile to drag from (issue #384).
public enum HostDrop: Equatable, Sendable {
    /// The open notes at the playhead, as an FCPXML project of to-do markers
    case markers(name: String, count: Int, fcpxml: String)
    /// A line of the script to drag in as a Basic Title (issue #386), fetched on drop
    case title(text: String, seconds: Double)

    /// Reads a `filmcolab` message from the page; nil for other messages.
    public init?(type: String, body: [String: Any]) {
        switch type {
        case "markers":
            guard let fcpxml = body["fcpxml"] as? String, !fcpxml.isEmpty else { return nil }
            let name = (body["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "FilmColab notes.fcpxml"
            let count = (body["count"] as? NSNumber)?.intValue ?? 0
            self = .markers(name: name, count: max(0, count), fcpxml: fcpxml)
        case "title":
            let text = ((body["text"] as? String) ?? "")
                .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            guard !text.isEmpty else { return nil }
            let seconds = (body["seconds"] as? NSNumber)?.doubleValue ?? 3
            self = .title(text: String(text.prefix(500)), seconds: seconds > 0 ? seconds : 3)
        default:
            return nil
        }
    }

    public var heading: String {
        switch self {
        case .markers(_, let count, _):
            return count > 0 ? "Drag \(countOf(count, "note")) to the timeline" : "Drag the notes to the timeline"
        case .title(let text, _):
            let short = text.count > 40 ? String(text.prefix(39)) + "…" : text
            return "Drag \u{201C}\(short)\u{201D} as a title"
        }
    }

    public var detail: String {
        switch self {
        case .markers:
            return "Drop at the start of the edit. They become to-do markers."
        case .title(_, let seconds):
            return "Drop on the timeline. It lands as a \(formatLength(Int(seconds.rounded()))) Basic Title."
        }
    }

    /// The name Final Cut sees, without the extension
    public var dragName: String {
        switch self {
        case .markers(let name, _, _):
            return name.hasSuffix(".fcpxml") ? String(name.dropLast(".fcpxml".count)) : name
        case .title(let text, _):
            return String(text.prefix(60))
        }
    }

    /// The FCPXML when the page already sent it
    public var fcpxmlData: Data? {
        switch self {
        case .markers(_, _, let fcpxml):
            return Data(fcpxml.utf8)
        case .title:
            return nil
        }
    }
}
