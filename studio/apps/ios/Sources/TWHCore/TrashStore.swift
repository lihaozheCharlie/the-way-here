import Foundation

/// Records deleted on this phone wait 30 days here, on this device only. The shared
/// knowledge base never holds trash, so the Mac sees an ordinary deleted source.
public actor TrashStore {
    private let directory: URL
    let files = FileManager.default
    public init(directory: URL) { self.directory = directory.standardizedFileURL }
    nonisolated func blob(_ id: String) -> URL { directory.appendingPathComponent(id + ".md") }
    nonisolated func file(_ id: String) -> URL { directory.appendingPathComponent(id + ".json") }

    public func entries() throws -> [TrashEntry] {
        guard files.fileExists(atPath: directory.path) else { return [] }
        return try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }
            .compactMap { try? JSONDecoder().decode(TrashEntry.self, from: Data(contentsOf: $0)) }
            .filter { $0.restoredAt == nil && $0.purgedAt == nil }
            .sorted { $0.deletedAt > $1.deletedAt }
    }

    @discardableResult public func add(path: String, bytes: Data) throws -> TrashEntry {
        guard MobileProtocol.validPath(path) else { throw MobileError.invalidPath }
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        let entry = TrashEntry(id: UUID().uuidString.lowercased(), path: path, deletedAt: MobileProtocol.timestamp())
        try bytes.write(to: blob(entry.id), options: .withoutOverwriting)
        try MobileProtocol.encoder().encode(entry).write(to: file(entry.id), options: .atomic)
        return entry
    }

    @discardableResult public func restore(_ entry: TrashEntry, into store: KnowledgeBaseStore) async throws -> String {
        guard entry.purgedAt == nil, entry.restoredAt == nil, MobileProtocol.validID(entry.id), let deleted = MobileProtocol.date(entry.deletedAt), Date().timeIntervalSince(deleted) < TrashEntry.retention else { throw MobileError.unavailable("这份记录已超过 30 天恢复期限。") }
        let path = try await store.restore(bytes: Data(contentsOf: blob(entry.id)), to: entry.path)
        var restored = entry; restored.restoredAt = MobileProtocol.timestamp()
        try MobileProtocol.encoder().encode(restored).write(to: file(entry.id), options: .atomic)
        try? files.removeItem(at: blob(entry.id))
        return path
    }

    public func purgeExpired(now: Date = Date()) throws {
        guard files.fileExists(atPath: directory.path) else { return }
        for item in try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) where item.pathExtension == "json" {
            guard var entry = try? JSONDecoder().decode(TrashEntry.self, from: Data(contentsOf: item)), entry.purgedAt == nil, let deleted = MobileProtocol.date(entry.deletedAt), now.timeIntervalSince(deleted) >= TrashEntry.retention else { continue }
            entry.purgedAt = entry.restoredAt ?? MobileProtocol.timestamp(now)
            try MobileProtocol.encoder().encode(entry).write(to: item, options: .atomic)
            try? files.removeItem(at: blob(entry.id))
        }
    }
}
