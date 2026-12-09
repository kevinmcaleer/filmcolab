import Foundation

/// What the panel knows about Final Cut's timeline: the open project's name
/// and the playhead, in seconds from the project's start.
struct TimelineState: Equatable {
    var sequenceName: String?
    var playheadSeconds: Double?
}

#if canImport(ProExtensionHost)
import CoreMedia
import ProExtensionHost

/// Watches Final Cut's timeline through the Workflow Extensions SDK and moves
/// its playhead (issue #151).
final class TimelineBridge: NSObject, FCPXTimelineObserver {
    var onChange: ((TimelineState) -> Void)?
    private var isObserving = false

    private var timeline: FCPXTimeline? {
        (ProExtensionHostSingleton() as? FCPXHost)?.timeline
    }

    var isAvailable: Bool { timeline != nil }

    func start() {
        guard !isObserving, let timeline else { return }
        timeline.add(self)
        isObserving = true
        report()
    }

    func stop() {
        guard isObserving else { return }
        timeline?.remove(self)
        isObserving = false
    }

    /// Moves the playhead to a time from the open project's start.
    @discardableResult
    func movePlayhead(toSeconds seconds: Double) -> Bool {
        guard let timeline, let sequence = timeline.activeSequence else { return false }
        let target = CMTimeAdd(sequence.startTime, CMTime(seconds: seconds, preferredTimescale: 2500))
        _ = timeline.movePlayhead(to: target)
        return true
    }

    func activeSequenceChanged() { report() }
    func playheadTimeChanged() { report() }
    func sequenceTimeRangeChanged() { report() }

    private func report() {
        guard let timeline else { return }
        let sequence = timeline.activeSequence
        var seconds: Double?
        if let sequence {
            let offset = CMTimeSubtract(timeline.playheadTime(), sequence.startTime)
            if offset.isNumeric { seconds = CMTimeGetSeconds(offset) }
        }
        let state = TimelineState(sequenceName: sequence?.name, playheadSeconds: seconds)
        DispatchQueue.main.async { [weak self] in self?.onChange?(state) }
    }
}
#else
/// Built without the Workflow Extensions SDK (as on CI): no timeline access.
final class TimelineBridge: NSObject {
    var onChange: ((TimelineState) -> Void)?
    var isAvailable: Bool { false }
    func start() {}
    func stop() {}
    @discardableResult
    func movePlayhead(toSeconds seconds: Double) -> Bool { false }
}
#endif
