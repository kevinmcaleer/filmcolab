import Foundation

/// A one-time code a phone scans to become this project's teleprompter display,
/// from `POST /api/storyboards/{id}/teleprompter/pairing` (issue #341).
public struct Pairing: Decodable, Hashable {
    public let code: String
    public let absoluteURL: String
    public let expiresAtText: String

    enum CodingKeys: String, CodingKey {
        case code
        case absoluteURL = "absolute_url"
        case expiresAtText = "expires_at"
    }

    public init(code: String, absoluteURL: String, expiresAtText: String) {
        self.code = code
        self.absoluteURL = absoluteURL
        self.expiresAtText = expiresAtText
    }

    /// When the code stops working. The server sends ISO 8601, with or
    /// without fractional seconds and with or without a zone (then UTC).
    public var expiresAt: Date? { parseServerDate(expiresAtText) }

    public func isExpired(at now: Date = Date()) -> Bool {
        guard let expiresAt else { return false }
        return expiresAt <= now
    }
}

func parseServerDate(_ text: String) -> Date? {
    let hasZone = text.hasSuffix("Z") || text.range(of: #"[+-]\d\d:?\d\d$"#, options: .regularExpression) != nil
    let zoned = hasZone ? text : text + "Z"
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: zoned) { return date }
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: zoned)
}
