import Foundation

/// Finds the content folders at a location: what a Mac or this phone put directly under its root.
public enum LibraryDiscovery {
    public struct Scan: Sendable {
        public var libraries: [DiscoveredLibrary] = []
        /// Folder names whose manifest could not be read, so one broken folder hides no other.
        public var problems: [String] = []
        public init() {}
    }

    /// Content folders directly under `root`, each carrying its manifest.
    public static func scan(under root: URL, location: LibraryLocation) throws -> Scan {
        var scan = Scan()
        guard FileManager.default.fileExists(atPath: root.path) else { return scan }
        for directory in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey]) {
            guard !directory.lastPathComponent.hasPrefix(".") else { continue }
            do {
                // One entry iCloud has not finished materialising must not hide the libraries beside it.
                let values = try directory.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard values.isDirectory == true, values.isSymbolicLink != true else { continue }
                guard let manifest = try ContentManifest.read(from: directory) else { continue }
                try manifest.validate()
                scan.libraries.append(DiscoveredLibrary(root: directory, manifest: manifest, location: location))
            } catch { scan.problems.append(directory.lastPathComponent) }
        }
        scan.libraries.sort { $0.directory.localizedStandardCompare($1.directory) == .orderedAscending }
        return scan
    }

    /// The library the app last opened, for an extension that has no screen to choose one.
    /// `directory` is the folder's name under the location's root, spaces included.
    public static func library(directory: String, knowledgeBaseId: String, under root: URL) throws -> KnowledgeBaseStore {
        guard MobileProtocol.validSourceFolder(directory), MobileProtocol.validID(knowledgeBaseId) else { throw MobileError.unavailable("请先打开 The Way Here 并连接知识库，再从其他 App 分享。") }
        let folder = root.appendingPathComponent(directory, isDirectory: true)
        guard let manifest = try ContentManifest.read(from: folder), let base = manifest.bases.first(where: { $0.id == knowledgeBaseId }) else { throw MobileError.unavailable("知识库没有连接上。请打开 The Way Here 检查后重试。") }
        return try KnowledgeBaseStore(root: folder, base: base)
    }

    /// A new device sees the container's files late. Ask iCloud for every manifest first,
    /// so a folder that has not arrived yet is not mistaken for "nothing shared".
    public static func downloadManifests(under base: URL, timeout: TimeInterval = 8) async throws {
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            CloudMetadata.beneath(base),
            NSPredicate(format: "%K == %@", NSMetadataItemFSNameKey, ContentManifest.filename),
        ])
        let waiting = await CloudMetadata.items(matching: predicate, timeout: min(timeout, 4)).compactMap(\.path).map { URL(fileURLWithPath: $0) }
        for file in waiting { try? FileManager.default.startDownloadingUbiquitousItem(at: file) }
        let deadline = Date().addingTimeInterval(timeout)
        while waiting.contains(where: { !FileManager.default.fileExists(atPath: $0.path) }) && Date() < deadline { try await Task.sleep(for: .milliseconds(200)) }
    }
}
