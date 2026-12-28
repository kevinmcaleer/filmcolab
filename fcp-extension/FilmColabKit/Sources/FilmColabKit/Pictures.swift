import Foundation

// Pictures from silent clips (issue #678). B-roll has no words, so a few
// small stills are taken from each silent clip on the Mac and, once the
// person has seen what it will cost, sent with the footage brief to their
// own AI model. With no model connected, this Mac's own picture labels are
// matched to the shots instead: free, and rougher.

/// A small still from a clip, as the footage brief takes it.
public struct BriefFrame: Encodable, Equatable, Sendable {
    /// Where in the clip it was taken
    public let seconds: Double
    /// The JPEG's bytes, in base64
    public let jpeg: String

    public init(seconds: Double, jpeg: String) {
        self.seconds = seconds
        self.jpeg = jpeg
    }
}

/// How many stills are taken and sent.
public enum StillsPlan {
    /// Stills taken from each silent clip
    public static let perClip = 4
    /// The server takes at most this many in one call
    public static let picturesPerCall = 32
    /// A clip with fewer words heard than this is treated as silent
    public static let fewWords = 15
    /// The longest side of a still, in pixels
    public static let longSide = 512
}

/// Whether a clip says too little for its words to place it, so its
/// pictures are worth a look.
public func wantsPictures(_ transcript: Transcript) -> Bool {
    transcript.duration > 0 && transcript.words.count < StillsPlan.fewWords
}

/// Where to take stills from a clip: evenly through it, never at the very
/// start or end, where a clip is often still settling. A clip under four
/// seconds gets one, from its middle.
public func stillTimes(duration: Double, count: Int = StillsPlan.perClip) -> [Double] {
    guard duration > 0, count > 0 else { return [] }
    let taken = duration < 4 ? 1 : count
    return (0..<taken).map { (Double($0) + 0.5) / Double(taken) * duration }
}

/// What the server says a brief would cost, before anything is sent.
public struct BriefEstimate: Decodable, Equatable, Sendable {
    /// False when the person has no AI model connected
    public let connected: Bool
    public let estimateMicrodollars: Int?
    public let pictures: Int?
    public let modelLabel: String?

    public init(connected: Bool, estimateMicrodollars: Int? = nil, pictures: Int? = nil, modelLabel: String? = nil) {
        self.connected = connected
        self.estimateMicrodollars = estimateMicrodollars
        self.pictures = pictures
        self.modelLabel = modelLabel
    }

    enum CodingKeys: String, CodingKey {
        case connected, pictures
        case estimateMicrodollars = "estimate_microdollars"
        case modelLabel = "model_label"
    }
}

/// A cost in words: "under 1 cent" or "about $0.04".
public func costText(microdollars: Int) -> String {
    if microdollars < 10_000 { return "under 1 cent" }
    return String(format: "about $%.2f", Double(microdollars) / 1_000_000)
}

/// What the person agrees to before stills are sent, such as "Stanley will
/// read 20 clips and look at 4 pictures from each of 12 silent ones: about
/// $0.03 with Claude Haiku 5.5, on your own key."
public func askLine(clips: [ClipForBrief], microdollars: Int, modelLabel: String?) -> String {
    let framed = clips.filter { !$0.frames.isEmpty }
    let pictures = framed.reduce(0) { $0 + $1.frames.count }
    let read = clips.count == 1 ? "1 clip" : "\(clips.count) clips"
    var look: String
    if framed.count == 1 {
        look = pictures == 1 ? "1 picture from a silent one" : "\(pictures) pictures from a silent one"
    } else if framed.allSatisfy({ $0.frames.count == StillsPlan.perClip }) {
        look = "\(StillsPlan.perClip) pictures from each of \(framed.count) silent ones"
    } else {
        look = "\(pictures) pictures from \(framed.count) silent ones"
    }
    let with = modelLabel.map { " with \($0)" } ?? ""
    return "Stanley will read \(read) and look at \(look): \(costText(microdollars: microdollars))\(with), on your own key."
}

/// A word as labels and shot text are compared: lower case, without a plural s.
private func labelStem(_ word: String) -> String {
    word.count > 4 && word.hasSuffix("s") && !word.hasSuffix("ss") ? String(word.dropLast()) : word
}

private func stems(_ text: String) -> Set<String> {
    var words: Set<String> = []
    for token in matchTokens(text.replacingOccurrences(of: "_", with: " "))
    where token.count >= 3 && !commonWords.contains(token) {
        words.insert(labelStem(token))
    }
    return words
}

/// Where a silent clip seems to belong from the labels this Mac gave its
/// pictures, such as "workbench" or "computer keyboard": the shot whose
/// title, direction or text uses the most of them, when one stands out.
/// The summary always says what was seen. Nil when nothing was seen.
public func pictureLabelBrief(labels: [String], outline: StoryboardOutline) -> ClipBrief? {
    let shown = labels.prefix(4).map { $0.replacingOccurrences(of: "_", with: " ") }
    guard !shown.isEmpty else { return nil }
    let seen = stems(labels.joined(separator: " "))
    let summary = "Looks like " + shown.joined(separator: ", ")
    var best: (scene: StoryboardScene, shot: Shot?, score: Int)?
    var tied = false
    for scene in outline.scenes {
        let sceneScore = seen.intersection(stems(scene.title)).count
        var candidates: [(Shot?, Int)] = [(nil, sceneScore)]
        for shot in scene.shots {
            let text = [shot.title, shot.cameraDirection ?? "", shot.markdownContent ?? shot.dialogue ?? ""]
                .joined(separator: " ")
            candidates.append((shot, sceneScore + seen.intersection(stems(text)).count))
        }
        for (shot, score) in candidates where score > 0 {
            if let current = best, score < current.score { continue }
            if let current = best, score == current.score {
                // The same scene again, by a shot that says no more than the scene, is no tie
                if current.scene.id != scene.id { tied = true }
                continue
            }
            best = (scene, shot, score)
            tied = false
        }
    }
    guard let found = best, !tied else {
        return ClipBrief(summary: summary, reason: "Picture labels from this Mac", onDevice: true)
    }
    let place = found.shot.map { "shot “\($0.title)”" } ?? "scene “\(found.scene.title)”"
    return ClipBrief(summary: summary, sceneID: found.scene.id, shotID: found.shot?.id,
                     confidence: found.score >= 2 ? 0.6 : 0.5,
                     reason: "Picture labels from this Mac match \(place)", onDevice: true)
}
