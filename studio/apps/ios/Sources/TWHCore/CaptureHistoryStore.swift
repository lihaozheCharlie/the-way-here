import Foundation

/// Unsaved text and this phone's saved captures, kept on the device apart from the knowledge base.
public actor CaptureHistoryStore {
    private let knowledgeBaseId: String
    private let file: URL
    let files = FileManager.default
    public init(directory: URL, knowledgeBaseId: String) throws {
        guard MobileProtocol.validID(knowledgeBaseId) else { throw MobileError.invalidPath }
        self.knowledgeBaseId = knowledgeBaseId
        file = directory.appendingPathComponent(knowledgeBaseId + ".json")
    }
    private func load() throws -> [Draft] {
        guard files.fileExists(atPath: file.path) else { return [] }
        return try JSONDecoder().decode([Draft].self, from: Data(contentsOf: file))
    }
    private func write(_ drafts: [Draft]) throws {
        try files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try MobileProtocol.encoder().encode(drafts).write(to: file, options: .atomic)
    }
    public func drafts() throws -> [Draft] { try load().sorted { $0.updatedAt > $1.updatedAt } }
    public func save(_ draft: Draft) throws {
        guard draft.knowledgeBaseId == knowledgeBaseId else { throw MobileError.invalidData("草稿不属于当前知识库。") }
        try write(try load().filter { $0.id != draft.id } + [draft])
    }
    public func remove(id: String) throws { try write(try load().filter { $0.id != id }) }
}
