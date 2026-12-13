import Foundation

/// Converts between two clocks for the same project: Final Cut's, in the
/// FCPXML export's project (scene cards included, its own default lengths,
/// from `TimelineMap`), and the companion page's, where only shots take time
/// (`StoryboardOutline.shotStarts`). Issue #339.
public struct PlayheadMapper {
    public let outline: StoryboardOutline
    public let map: TimelineMap

    public init(outline: StoryboardOutline, map: TimelineMap) {
        self.outline = outline
        self.map = map
    }

    /// Where Final Cut's playhead is on the companion's clock. On a scene card
    /// it is the start of the scene's first shot.
    public func companionSeconds(fromExport seconds: Double) -> Double? {
        guard let entry = map.card(at: seconds) else { return nil }
        let starts = outline.shotStarts
        if let start = starts[entry.cardID], let shot = outline.timedShots.first(where: { $0.id == entry.cardID }) {
            let into = min(max(seconds - Double(entry.start), 0), Double(shot.seconds))
            return Double(start) + into
        }
        guard let scene = outline.scenes.first(where: { $0.id == entry.cardID }),
              let first = scene.shots.first(where: \.takesTime),
              let start = starts[first.id] else { return nil }
        return Double(start)
    }

    /// Where a time on the companion's clock is in Final Cut's export.
    public func exportSeconds(fromCompanion seconds: Double) -> Double? {
        let shots = outline.timedShots
        guard !shots.isEmpty else { return nil }
        let starts = outline.shotStarts
        let clamped = max(seconds, 0)
        let shot = shots.last { Double(starts[$0.id] ?? 0) <= clamped } ?? shots[0]
        guard let entry = map.cards.first(where: { $0.cardID == shot.id }) else { return nil }
        let into = min(clamped - Double(starts[shot.id] ?? 0), Double(entry.duration))
        return Double(entry.start) + max(into, 0)
    }
}
