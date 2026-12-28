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

    /// A device sees the container's files late, and iCloud may leave a manifest as a placeholder
    /// that exists in listings but cannot be read. Ask for every manifest to be downloaded and
    /// wait until its bytes are here, so an unreadable manifest is not mistaken for "nothing shared".
    public static func downloadManifests(under base: URL, timeout: TimeInterval = 8) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            CloudMetadata.beneath(base),
            NSPredicate(format: "%K == %@", NSMetadataItemFSNameKey, ContentManifest.filename),
        ])
        let queried = await CloudMetadata.items(matching: predicate, timeout: min(timeout, 4)).compactMap(\.path).map { URL(fileURLWithPath: $0) }
        var files = Set(queried)
        // iCloud metadata can be empty while the folder list is already here; look beside it too.
        if let folders = try? FileManager.default.contentsOfDirectory(at: base, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey]) {
            for folder in folders where !folder.lastPathComponent.hasPrefix(".") {
                let candidate = folder.appendingPathComponent(ContentManifest.filename)
                if FileManager.default.fileExists(atPath: candidate.path) { files.insert(candidate) }
            }
        }
        for file in files where !isDownloaded(file) { try? FileManager.default.startDownloadingUbiquitousItem(at: file) }
        while files.contains(where: { !isDownloaded($0) }) && Date() < deadline {
            try await Task.sleep(for: .milliseconds(200))
        }
    }

    /// A local file, or a ubiquitous one whose bytes are on this device. `fileExists` alone is
    /// true for an iCloud placeholder that would fail or block to read.
    public static func isDownloaded(_ file: URL) -> Bool {
        guard FileManager.default.fileExists(atPath: file.path) else { return false }
        guard let values = try? file.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey]),
              values.isUbiquitousItem == true else { return true }
        return values.ubiquitousItemDownloadingStatus == .current || values.ubiquitousItemDownloadingStatus == .downloaded
    }
}
