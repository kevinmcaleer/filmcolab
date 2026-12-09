import Foundation
import FilmColabKit

/// An item provider that hands Final Cut FCPXML when a drag is dropped.
/// The document is fetched only then, so starting a drag costs nothing
/// (Apple: "Supporting Drag and Drop for Data Sent to Final Cut Pro").
func fcpxmlItemProvider(named name: String, load: @escaping @Sendable () async throws -> Data) -> NSItemProvider {
    let provider = NSItemProvider()
    provider.suggestedName = name
    let cache = FCPXMLCache(load: load)
    for type in fcpxmlPasteboardTypes {
        provider.registerDataRepresentation(forTypeIdentifier: type, visibility: .all) { completion in
            Task {
                do {
                    completion(try await cache.data(), nil)
                } catch {
                    completion(nil, error)
                }
            }
            return nil
        }
    }
    return provider
}

/// Final Cut may ask for more than one type: fetch the document once.
private actor FCPXMLCache {
    private let load: @Sendable () async throws -> Data
    private var task: Task<Data, Error>?

    init(load: @escaping @Sendable () async throws -> Data) {
        self.load = load
    }

    func data() async throws -> Data {
        if let task { return try await task.value }
        let task = Task { try await load() }
        self.task = task
        return try await task.value
    }
}
