import Foundation

/// Lengths read "14s" under a minute and "1m 5s" above, as in the web app.
public func formatLength(_ seconds: Int) -> String {
    guard seconds >= 60 else { return "\(max(seconds, 0))s" }
    let minutes = seconds / 60
    let rest = seconds % 60
    return rest == 0 ? "\(minutes)m" : "\(minutes)m \(rest)s"
}

/// Timeline positions read "0:14" and "1:05".
public func formatPosition(_ seconds: Int) -> String {
    let clamped = max(seconds, 0)
    return String(format: "%d:%02d", clamped / 60, clamped % 60)
}

/// "1 shot", "3 shots".
public func countOf(_ count: Int, _ noun: String) -> String {
    "\(count) \(noun)\(count == 1 ? "" : "s")"
}
