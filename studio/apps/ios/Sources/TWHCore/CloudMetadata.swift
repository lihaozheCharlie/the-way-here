import Foundation

/// iCloud reports files a device has not downloaded only through metadata. The query
/// needs a run loop, so it runs on the main actor and stops after its first gathering.
@MainActor enum CloudMetadata {
    struct Item: Sendable {
        var path: String?
        var name: String?
        var modifiedAt: Date?
    }

    /// Queries in flight. Nothing else holds a gatherer, and its observers only observe it.
    private static var active: [ObjectIdentifier: Gatherer] = [:]

    static func items(matching predicate: NSPredicate, timeout: TimeInterval) async -> [Item] {
        let gatherer = Gatherer(predicate: predicate)
        return await withCheckedContinuation { continuation in
            gatherer.completion = { continuation.resume(returning: $0) }
            active[ObjectIdentifier(gatherer)] = gatherer
            gatherer.start(timeout: timeout)
        }
    }

    /// Matches anything below `directory`. The container URL the app holds and the path
    /// iCloud reports can differ in the /private prefix, so both spellings are accepted.
    nonisolated static func beneath(_ directory: URL) -> NSPredicate {
        let spellings = Set([MobileProtocol.systemPath(directory.path), directory.path]).sorted()
        return NSCompoundPredicate(orPredicateWithSubpredicates: spellings.map { NSPredicate(format: "%K BEGINSWITH %@", NSMetadataItemPathKey, $0 + "/") })
    }

    @MainActor private final class Gatherer {
        private let query = NSMetadataQuery()
        var completion: ([Item]) -> Void = { _ in }
        private var observers: [NSObjectProtocol] = []
        private var timeout: DispatchWorkItem?
        private var finished = false
        init(predicate: NSPredicate) {
            query.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
            query.predicate = predicate
            query.valueListAttributes = [NSMetadataItemPathKey, NSMetadataItemFSNameKey, NSMetadataItemFSContentChangeDateKey]
        }
        fileprivate func start(timeout seconds: TimeInterval) {
            observers.append(NotificationCenter.default.addObserver(forName: .NSMetadataQueryDidFinishGathering, object: query, queue: .main) { [weak self] _ in Task { @MainActor in self?.finish() } })
            let work = DispatchWorkItem { [weak self] in Task { @MainActor in self?.finish() } }
            timeout = work
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
            query.start()
        }
        private func finish() {
            guard !finished else { return }
            finished = true
            timeout?.cancel()
            // Read before stopping: the query drops its results once stopped.
            let items = (query.results as? [NSMetadataItem] ?? []).map { item in
                Item(path: item.value(forAttribute: NSMetadataItemPathKey) as? String, name: item.value(forAttribute: NSMetadataItemFSNameKey) as? String, modifiedAt: item.value(forAttribute: NSMetadataItemFSContentChangeDateKey) as? Date)
            }
            query.stop()
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            CloudMetadata.active[ObjectIdentifier(self)] = nil
            completion(items)
        }
    }
}
