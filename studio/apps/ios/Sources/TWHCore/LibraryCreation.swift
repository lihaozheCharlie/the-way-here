import Foundation

/// Writes the folder the Mac opens for a knowledge base made on this phone: the same manifest and
/// `app/<id>/` layout the Mac writes for one it makes itself (ARCHITECTURE.md → iPhone).
public enum LibraryCreation {
    /// One content folder with one empty knowledge base, directly under `root` and named after the knowledge base.
    public static func create(named name: String, under root: URL, location: LibraryLocation) throws -> DiscoveredLibrary {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 40 else { throw MobileError.invalidData(trimmed.isEmpty ? "请为知识库起一个名字" : "知识库名称不能超过 40 个字符") }
        // The Mac numbers its own ids `personal`, `personal-2`, …; this prefix keeps the two from meeting.
        let id = "iphone-" + String(MobileProtocol.hash(Data(UUID().uuidString.utf8)).prefix(8))
        let base = KnowledgeBase(id: id, name: trimmed, sourcesPath: "app/\(id)/sources", wikiPath: "app/\(id)/wiki")
        let manifest = ContentManifest(formatVersion: ContentManifest.supportedVersion, defaultKnowledgeBase: id, knowledgeBases: [id: .init(name: trimmed, paths: .init(wiki: base.wikiPath, sources: base.sourcesPath))])
        let folder = try availableFolderName(folderName(trimmed), under: root)
        let target = root.appendingPathComponent(folder, isDirectory: true)
        for path in [base.sourcesPath, base.wikiPath] { try FileManager.default.createDirectory(at: target.appendingPathComponent(path), withIntermediateDirectories: true) }
        try write(manifest, to: target)
        return DiscoveredLibrary(root: target, manifest: manifest, location: location)
    }

    /// Moves a device library into iCloud. Everything but the manifest is copied first and the manifest
    /// follows, so a destination carrying this library's manifest is a finished copy. One holding anything
    /// else is left alone and another name is taken. The source stays for the caller to remove.
    public static func copy(_ library: DiscoveredLibrary, to root: URL) throws -> DiscoveredLibrary {
        guard library.location == .device, let manifest = try ContentManifest.read(from: library.root) else { throw MobileError.invalidPath }
        let existing = root.appendingPathComponent(library.directory)
        if try ContentManifest.read(from: existing) == manifest { return DiscoveredLibrary(root: existing, manifest: manifest, location: .iCloud) }
        var folder = library.directory
        if FileManager.default.fileExists(atPath: existing.path) { folder = try availableFolderName(folder, under: root) }
        let target = root.appendingPathComponent(folder, isDirectory: true)
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        for item in try FileManager.default.contentsOfDirectory(at: library.root, includingPropertiesForKeys: nil) where item.lastPathComponent != ContentManifest.filename {
            try FileManager.default.copyItem(at: item, to: target.appendingPathComponent(item.lastPathComponent))
        }
        try write(manifest, to: target)
        return DiscoveredLibrary(root: target, manifest: manifest, location: .iCloud)
    }

    /// Written last, so that a folder carrying a manifest is complete.
    static func write(_ manifest: ContentManifest, to folder: URL) throws {
        let target = folder.appendingPathComponent(ContentManifest.filename), data = try MobileProtocol.encoder().encode(manifest)
        var coordination: NSError?; var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: target, options: .forReplacing, error: &coordination) { coordinated in do { try data.write(to: coordinated, options: .atomic) } catch { failure = error } }
        if let coordination { throw coordination }; if let failure { throw failure }
    }
    /// The knowledge base's name as a folder name, without what a folder name cannot hold.
    static func folderName(_ name: String) -> String {
        let cleaned = String(name.map { ("/\\:?*\"<>|".contains($0) || $0.unicodeScalars.contains { $0.value < 32 || $0.value == 127 }) ? " " : $0 })
        var folder = String(cleaned.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(60))
        while folder.hasPrefix(".") { folder.removeFirst() }
        return folder.isEmpty ? "知识库" : folder
    }
    /// `wanted`, then " 2" up to " 99": the first name no folder under `root` has, and a random one past those.
    static func availableFolderName(_ wanted: String, under root: URL) -> String {
        ([wanted] + (2...99).map { "\(wanted) \($0)" }).first { !FileManager.default.fileExists(atPath: root.appendingPathComponent($0).path) } ?? wanted + " " + UUID().uuidString
    }
}
