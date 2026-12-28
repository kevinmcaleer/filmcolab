import AVFoundation
import AppKit
import Vision
import FilmColabKit

/// A still taken from a clip on this Mac (issue #678).
struct Still {
    let seconds: Double
    let jpeg: Data
    let image: CGImage

    var frame: BriefFrame { BriefFrame(seconds: seconds, jpeg: jpeg.base64EncodedString()) }
}

/// Takes a few small stills from a clip, and labels what is in them with
/// Apple's own on-device image classifier. Nothing here leaves the Mac.
enum FrameGrabber {
    /// Small JPEGs at these times in the clip. A time that can't be read is skipped.
    nonisolated static func stills(of path: String, at times: [Double]) async -> [Still] {
        let url = URL(fileURLWithPath: path)
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard FileManager.default.isReadableFile(atPath: url.path) else { return [] }
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        let side = CGFloat(StillsPlan.longSide)
        generator.maximumSize = CGSize(width: side, height: side)
        // Any frame near the time will do, and the nearest keyframe is much quicker to read
        let tolerance = CMTime(seconds: 1, preferredTimescale: 600)
        generator.requestedTimeToleranceBefore = tolerance
        generator.requestedTimeToleranceAfter = tolerance
        var stills: [Still] = []
        for seconds in times {
            guard let image = try? await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600)).image,
                  let jpeg = jpegData(image) else { continue }
            stills.append(Still(seconds: seconds, jpeg: jpeg, image: image))
        }
        return stills
    }

    nonisolated static func jpegData(_ image: CGImage, quality: Double = 0.6) -> Data? {
        NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: quality])
    }

    /// The labels this Mac is surest of across the stills, best first, such as "workbench".
    nonisolated static func labels(of images: [CGImage], keep: Int = 6) -> [String] {
        var best: [String: Float] = [:]
        for image in images {
            let request = VNClassifyImageRequest()
            let handler = VNImageRequestHandler(cgImage: image, options: [:])
            guard (try? handler.perform([request])) != nil else { continue }
            for item in request.results ?? [] where item.confidence >= 0.3 {
                best[item.identifier] = max(best[item.identifier] ?? 0, item.confidence)
            }
        }
        let ranked = best.sorted { $0.value == $1.value ? $0.key < $1.key : $0.value > $1.value }
        return ranked.prefix(keep).map { $0.key.replacingOccurrences(of: "_", with: " ") }
    }
}
