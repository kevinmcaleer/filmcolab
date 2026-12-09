import Foundation

/// Turns what someone types in the server field into a base URL.
///
/// "filmcolab.net" becomes "https://filmcolab.net"; a trailing slash or path
/// is dropped, so "https://www.filmcolab.net/projects/" works too. Plain
/// http is allowed only for local development servers.
public func serverURL(from typed: String) -> URL? {
    let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let withScheme = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
    guard var parts = URLComponents(string: withScheme),
          let scheme = parts.scheme?.lowercased(),
          let host = parts.host, !host.isEmpty else { return nil }
    guard scheme == "https" || (scheme == "http" && isLocal(host)) else { return nil }
    parts.scheme = scheme
    parts.path = ""
    parts.query = nil
    parts.fragment = nil
    return parts.url
}

/// A personal API token from the profile page starts with "fc_".
public func looksLikeAPIToken(_ token: String) -> Bool {
    let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.hasPrefix("fc_") && trimmed.count > 3
}

private func isLocal(_ host: String) -> Bool {
    host == "localhost" || host == "127.0.0.1" || host.hasSuffix(".local")
        || host.hasPrefix("192.168.") || host.hasPrefix("10.")
}
