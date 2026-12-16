import Foundation

// Help for footage the script does not cover word for word (epic 618): an
// unscripted video, or one whose script is still notes. A clip that says
// none of the script's lines can still be about one scene more than the
// others, going by the words of the scene's titles, notes and directions.

/// Words too common to say what a scene is about.
let commonWords: Set<String> = [
    "about", "after", "again", "also", "back", "because", "been", "before", "being", "between", "both", "could",
    "does", "doing", "done", "down", "each", "even", "every", "from", "going", "gonna", "have", "here", "into",
    "just", "know", "like", "little", "look", "made", "make", "more", "much", "need", "next", "okay", "only",
    "other", "over", "really", "right", "same", "should", "shot", "some", "something", "still", "take", "than",
    "that", "their", "them", "then", "there", "these", "they", "thing", "things", "think", "this", "those",
    "through", "time", "title", "very", "want", "well", "were", "what", "when", "where", "which", "while",
    "will", "with", "would", "your", "notes", "description", "beat", "scene",
]

/// The scene a clip seems to be about, and the words that say so.
public struct SceneSuggestion: Equatable, Sendable {
    public let sceneID: Int
    public let words: [String]

    public init(sceneID: Int, words: [String]) {
        self.sceneID = sceneID
        self.words = words
    }
}

/// How many words of the script are said aloud.
public func spokenWordCount(of outline: StoryboardOutline) -> Int {
    var count = 0
    for line in scriptLines(of: outline) { count += line.tokens.count }
    return count
}

/// Everything written about a scene: its title, its shots' titles and
/// directions, and every line of their text, notes and comments included.
func topicWords(of scene: StoryboardScene) -> Set<String> {
    var text = [scene.title]
    for shot in scene.shots {
        text.append(shot.title)
        if let direction = shot.cameraDirection { text.append(direction) }
        if let dialogue = shot.dialogue { text.append(dialogue) }
        if let markdown = shot.markdownContent { text.append(markdown) }
    }
    var words: Set<String> = []
    for token in matchTokens(text.joined(separator: "\n")) where token.count >= 4 && !commonWords.contains(token) {
        words.insert(token)
    }
    return words
}

/// For each clip, the scene whose own words it uses most, when one scene
/// stands out: at least `minimumWords` of its words, and clearly more than
/// any other scene. A word found in several scenes counts for less.
public func suggestScenes(for transcripts: [Transcript], outline: StoryboardOutline,
                          minimumWords: Int = 3, lead: Double = 1.3) -> [String: SceneSuggestion] {
    var topics: [(Int, Set<String>)] = []
    var spread: [String: Int] = [:]
    for scene in outline.scenes {
        let words = topicWords(of: scene)
        topics.append((scene.id, words))
        for word in words { spread[word, default: 0] += 1 }
    }
    guard topics.count > 1 else { return [:] }
    var suggestions: [String: SceneSuggestion] = [:]
    for record in transcripts {
        var heard: [String: Int] = [:]
        for word in record.words {
            for token in matchTokens(word.text) { heard[token, default: 0] += 1 }
        }
        guard !heard.isEmpty else { continue }
        var best: (Int, Double, [String])?
        var second = 0.0
        for (sceneID, words) in topics {
            var score = 0.0
            var found: [String] = []
            for word in words where heard[word] != nil {
                score += 1 / Double(spread[word] ?? 1)
                found.append(word)
            }
            if score > (best?.1 ?? 0) {
                second = best?.1 ?? 0
                best = (sceneID, score, found)
            } else if score > second {
                second = score
            }
        }
        guard let best, best.2.count >= minimumWords, best.1 >= lead * second else { continue }
        // The words said most, to show why
        let words = best.2.sorted { a, b in
            let first = heard[a] ?? 0, other = heard[b] ?? 0
            return first != other ? first > other : a < b
        }
        suggestions[record.path] = SceneSuggestion(sceneID: best.0, words: Array(words.prefix(4)))
    }
    return suggestions
}

/// What to tell someone whose clips did not sort themselves.
public enum FootageAdvice: Equatable, Sendable {
    /// Clips are still being read, or everything is in hand
    case none
    /// The clips have no speech at all
    case noSpeech
    /// The script has far fewer spoken words than the clips: it is notes, or the video is unscripted
    case thinScript(scriptWords: Int, heardWords: Int)
    /// There is a script and there is speech, and they do not match
    case noMatch(scriptWords: Int, heardWords: Int)
}

/// Why nothing was filed, from the numbers alone.
public func footageAdvice(sort: FootageSort, records: [Transcript], outline: StoryboardOutline) -> FootageAdvice {
    guard sort.clipCount > 0 else { return .none }
    var sorted = 0
    for scene in sort.scenes { sorted += scene.clips.count }
    // Most clips found a home: nothing to explain
    if sorted * 2 >= sort.clipCount { return .none }
    var heard = 0
    for record in records { heard += record.words.count }
    if heard == 0 { return .noSpeech }
    let script = spokenWordCount(of: outline)
    if script * 10 < heard { return .thinScript(scriptWords: script, heardWords: heard) }
    return sorted == 0 ? .noMatch(scriptWords: script, heardWords: heard) : .none
}
