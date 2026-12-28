import Foundation

/// Reads and writes one knowledge base inside its content folder. The files are the only
/// copy: iCloud carries changes between this phone and the Mac, so nothing is replicated,
/// queued or merged here.
public actor KnowledgeBaseStore {
    public nonisolated let root: URL
    public nonisolated let base: KnowledgeBase
    let files = FileManager.default
    private var ubiquitous: Bool?
    /// Each letter's heading and first sentence by change date, so the pass every few seconds reads a head again only when it changed.
    private var heads: [String: (modifiedAt: Date, title: String, excerpt: String?)] = [:]

    public init(root: URL, base: KnowledgeBase) throws {
        try base.validate()
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
        self.base = base
    }

    public func url(_ relative: String) throws -> URL { try MobileProtocol.checkedURL(relative, under: root) }

    /// The manifest as it is on disk now, for noticing a change made on the Mac.
    public func manifest() async throws -> ContentManifest {
        let file = root.appendingPathComponent(ContentManifest.filename)
        guard files.fileExists(atPath: file.path) else { throw MobileError.unavailable("这个文件夹里已经没有知识库清单，它可能已被移动。请在 Mac 上确认位置。") }
        try await ensureDownloaded(file)
        let value = try JSONDecoder().decode(ContentManifest.self, from: try readLocal(file))
        try value.validate()
        return value
    }

    private func isUbiquitous() throws -> Bool {
        if let ubiquitous { return ubiquitous }
        let value = try root.resourceValues(forKeys: [.isUbiquitousItemKey]).isUbiquitousItem == true
        ubiquitous = value
        return value
    }

    private func isLocal(_ target: URL) -> Bool {
        guard files.fileExists(atPath: target.path) else { return false }
        let values = try? target.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
        let status = values?.ubiquitousItemDownloadingStatus
        return values?.isUbiquitousItem != true || status == .current || status == .downloaded
    }

    /// A coordinated read does not wait for iCloud, so download first and give up rather than hang.
    private func ensureDownloaded(_ target: URL, timeout: TimeInterval = 30) async throws {
        if isLocal(target) { return }
        guard try isUbiquitous() else { throw MobileError.unavailable("找不到这份记录，它可能已在其他设备上被移动或删除。") }
        try files.startDownloadingUbiquitousItem(at: target)
        let deadline = Date().addingTimeInterval(timeout)
        while !isLocal(target) {
            if Date() >= deadline { throw MobileError.unavailable("这份记录还没有从 iCloud 下载到这台 iPhone，请检查网络后重试。") }
            try await Task.sleep(for: .milliseconds(200))
        }
    }

    public func read(_ path: String) async throws -> Data {
        let target = try url(path)
        try await ensureDownloaded(target)
        return try readLocal(target)
    }
    private func readLocal(_ target: URL) throws -> Data {
        var error: NSError?; var result: Result<Data, Error>?
        NSFileCoordinator().coordinate(readingItemAt: target, options: [], error: &error) { coordinated in result = Result { try Data(contentsOf: coordinated) } }
        if let error { throw error }; return try result!.get()
    }
    public func record(_ path: String) async throws -> Record {
        let data = try await read(path)
        guard let markdown = String(data: data, encoding: .utf8) else { throw MobileError.invalidData("这份记录不是 UTF-8 文本，请在 Mac 上检查；原文件已保留。") }
        return Record(path: path, markdown: markdown)
    }

    /// Every Markdown record under the sources directory. iCloud lists records this phone
    /// has not downloaded only through metadata, so both views are merged.
    public func recordSummaries(queryTimeout: TimeInterval = 4) async throws -> [RecordSummary] {
        let sources = try url(base.sourcesPath)
        guard files.fileExists(atPath: sources.path) else { return [] }
        var remote: [String: Date] = [:]
        if try isUbiquitous() { remote = try await remoteMarkdown(under: sources, timeout: queryTimeout) }
        var result: [RecordSummary] = []
        for path in try localMarkdown(under: sources, as: base.sourcesPath).union(remote.keys) {
            let file = root.appendingPathComponent(path)
            let date = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? remote[path] ?? .distantPast
            let local = isLocal(file)
            result.append(RecordSummary(path: path, modifiedAt: date, downloaded: local, excerpt: local ? Self.opening(of: file).excerpt : nil))
        }
        return result.sorted { $0.modifiedAt == $1.modifiedAt ? $0.path < $1.path : $0.modifiedAt > $1.modifiedAt }
    }

    /// The recent letters the Mac keeps in the wiki's "12 " section. As with the records, iCloud
    /// lists letters this phone has not downloaded only through metadata, so both views are merged.
    public func letterSummaries(queryTimeout: TimeInterval = 4) async throws -> [LetterSummary] {
        var paths = Set<String>(), remote: [String: Date] = [:]
        for (folder, relative) in try lettersSections() {
            paths.formUnion(try localMarkdown(under: folder, as: relative))
            if try isUbiquitous() { remote.merge(try await remoteMarkdown(under: folder, timeout: queryTimeout)) { _, new in new } }
        }
        var result: [LetterSummary] = []
        for path in paths.union(remote.keys) where Letters.isLetter(String(path.dropFirst(base.wikiPath.count + 1))) {
            let filename = (path as NSString).lastPathComponent
            let file = root.appendingPathComponent(path)
            let date = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? remote[path] ?? .distantPast
            let local = isLocal(file)
            let opened = local ? head(of: file, path: path, modifiedAt: date) : nil
            result.append(LetterSummary(path: path, day: Letters.day(in: filename) ?? MobileProtocol.calendarDate(date), modifiedAt: date, downloaded: local,
                                        title: opened?.title ?? Letters.name(filename), excerpt: opened?.excerpt))
        }
        return result.sorted { $0.day == $1.day ? $0.path < $1.path : $0.day > $1.day }
    }

    /// Each letter's heading and first sentence as last read, so a head is read again only when its change date moves.
    private func head(of file: URL, path: String, modifiedAt: Date) -> (title: String, excerpt: String?) {
        if let known = heads[path], known.modifiedAt == modifiedAt { return (known.title, known.excerpt) }
        let read = Self.opening(of: file)
        let value = (title: read.title.map(LetterDocument.words) ?? Letters.name((path as NSString).lastPathComponent), excerpt: read.excerpt.map(LetterDocument.words))
        heads[path] = (modifiedAt, value.title, value.excerpt)
        return value
    }

    /// The folders directly under the wiki that hold the letters, with their content-relative paths.
    private func lettersSections() throws -> [(url: URL, path: String)] {
        let wiki = try url(base.wikiPath)
        guard files.fileExists(atPath: wiki.path) else { return [] }
        return try files.contentsOfDirectory(at: wiki, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey]).compactMap { folder in
            let relative = base.wikiPath + "/" + folder.lastPathComponent
            guard folder.lastPathComponent.hasPrefix(Letters.section), MobileProtocol.validPath(relative) else { return nil }
            let values = try folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            return values.isDirectory == true && values.isSymbolicLink != true ? (url: folder, path: relative) : nil
        }
    }

    /// The head of a Markdown file past its front matter: its first-level heading and its first
    /// sentence, for telling pages apart in a list. Only the head is read, so listing a large
    /// knowledge base stays cheap.
    static func opening(of file: URL) -> (title: String?, excerpt: String?) {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return (nil, nil) }
        defer { try? handle.close() }
        var lines = String(decoding: (try? handle.read(upToCount: 4096)) ?? Data(), as: UTF8.self).split(separator: "\n", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if lines.first == "---" { lines = Array(lines.dropFirst().drop(while: { $0 != "---" }).dropFirst()) }
        return (lines.first { $0.hasPrefix("# ") }.map { String($0.dropFirst(2)) }, lines.first { !$0.hasPrefix("#") }.map { String($0.prefix(120)) })
    }

    /// Local Markdown files under a directory of this content folder, as content-relative paths.
    /// Hidden entries and links are skipped.
    func localMarkdown(under directory: URL, as relative: String) throws -> Set<String> {
        var result = Set<String>()
        guard let iterator = files.enumerator(atPath: directory.path) else { return [] }
        for case let child as String in iterator {
            if child.split(separator: "/").contains(where: { $0.hasPrefix(".") }) { iterator.skipDescendants(); continue }
            let file = directory.appendingPathComponent(child)
            let values = try file.resourceValues(forKeys: [.isSymbolicLinkKey, .isRegularFileKey])
            if values.isSymbolicLink == true { iterator.skipDescendants(); continue }
            if values.isRegularFile == true, file.pathExtension.lowercased() == "md" { result.insert(relative + "/" + child) }
        }
        return result
    }

    /// Markdown files iCloud knows about under a directory of this content folder, with their change dates.
    func remoteMarkdown(under directory: URL, timeout: TimeInterval) async throws -> [String: Date] {
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            CloudMetadata.beneath(directory),
            NSPredicate(format: "%K ENDSWITH[cd] %@", NSMetadataItemFSNameKey, ".md"),
            NSPredicate(format: "NOT (%K CONTAINS %@)", NSMetadataItemPathKey, "/."),
        ])
        return await CloudMetadata.items(matching: predicate, timeout: timeout).reduce(into: [:]) { result, item in
            guard let path = item.path, let date = item.modifiedAt else { return }
            if let relative = Self.contentRelativePath(path, root: root) { result[relative] = date }
        }
    }

    /// The content-relative path of an absolute path iCloud reported, or nil when it lies outside.
    static func contentRelativePath(_ absolute: String, root: URL) -> String? {
        let prefix = MobileProtocol.systemPath(root.path)
        let normalized = MobileProtocol.systemPath(absolute)
        guard normalized.hasPrefix(prefix + "/") else { return nil }
        let relative = String(normalized.dropFirst(prefix.count + 1))
        return MobileProtocol.validPath(relative) ? relative : nil
    }

    /// Folders that exist on this phone, plus every ancestor of a listed record.
    public func folders(containing records: [RecordSummary]) throws -> [String] {
        var result = Set<String>()
        let sources = try url(base.sourcesPath)
        if files.fileExists(atPath: sources.path), let iterator = files.enumerator(atPath: sources.path) {
            for case let child as String in iterator {
                let entry = sources.appendingPathComponent(child)
                let values = try entry.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                if values.isSymbolicLink == true || child.split(separator: "/").contains(where: { $0.hasPrefix(".") }) { iterator.skipDescendants(); continue }
                if values.isDirectory == true { result.insert(child) }
            }
        }
        for record in records {
            let parts = record.folder(in: base).split(separator: "/")
            for depth in parts.indices { result.insert(parts[...depth].joined(separator: "/")) }
        }
        return result.sorted()
    }

    public func createFolder(_ folder: String) throws {
        guard MobileProtocol.validSourceFolder(folder) else { throw MobileError.invalidPath }
        try files.createDirectory(at: try url(base.folderPath(folder)), withIntermediateDirectories: true)
    }

    /// Appends a record. Never overwrites: the name carries a fresh id.
    @discardableResult public func saveOriginal(text: String, folder: String) throws -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 50_000, MobileProtocol.validSourceFolder(folder) else { throw MobileError.invalidData("请填写有效的记录与保存位置。") }
        let date = MobileProtocol.calendarDate()
        let path = base.recordPath(folder: folder, filename: PhoneCapture.filename(date: date, id: UUID().uuidString.lowercased()))
        try write(Data(PhoneCapture.markdown(date: date, text: trimmed).utf8), to: path, exclusive: true)
        return path
    }

    /// Edits in place only while the file still matches what the editor opened.
    public func saveEdit(path: String, expectedHash: String, markdown: String) throws {
        guard path.hasPrefix(base.sourcesPath + "/"), path.hasSuffix(".md") else { throw MobileError.invalidPath }
        let target = try url(path)
        var coordinationError: NSError?; var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: target, options: [], error: &coordinationError) { coordinated in
            do {
                let current = try Data(contentsOf: coordinated)
                if MobileProtocol.hash(current) != expectedHash {
                    // iCloud names a copy it cannot merge “conflicted copy”, and the Mac counts on that name.
                    let copy = coordinated.deletingPathExtension().appendingPathExtension("conflicted copy-iPhone-\(UUID().uuidString.lowercased()).md")
                    try Data(markdown.utf8).write(to: copy, options: .withoutOverwriting)
                    failure = MobileError.conflict(copy)
                } else { try Data(markdown.utf8).write(to: coordinated, options: .atomic) }
            } catch { failure = error }
        }
        if let coordinationError { throw coordinationError }; if let failure { throw failure }
    }

    /// Ends a conflict the editor showed: keep the copy beside the original, or drop it.
    public func resolveConflict(path: String, expectedHash: String, markdown: String, conflictPath: String, keepCopy: Bool) throws {
        guard conflictPath.hasPrefix(base.sourcesPath + "/"), conflictPath.contains("conflicted copy"), path != conflictPath else { throw MobileError.invalidPath }
        guard !keepCopy else { return }
        if let remote = String(data: try readLocal(try url(path)), encoding: .utf8), markdown != remote { try saveEdit(path: path, expectedHash: expectedHash, markdown: markdown) }
        try remove(conflictPath)
    }

    public func remove(_ path: String) throws {
        guard path.hasPrefix(base.sourcesPath + "/") else { throw MobileError.invalidPath }
        let target = try url(path)
        var error: NSError?; var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: target, options: .forDeleting, error: &error) { coordinated in do { try files.removeItem(at: coordinated) } catch { failure = error } }
        if let error { throw error }; if let failure { throw failure }
    }

    /// Puts deleted bytes back. A record whose old name is taken again gets a marked name.
    @discardableResult public func restore(bytes: Data, to path: String) throws -> String {
        guard path.hasPrefix(base.sourcesPath + "/"), path.hasSuffix(".md") else { throw MobileError.invalidPath }
        if !files.fileExists(atPath: try url(path).path) { try write(bytes, to: path, exclusive: true); return path }
        var candidate = (path as NSString).deletingPathExtension + "（恢复）.md"
        if files.fileExists(atPath: try url(candidate).path) { candidate = (path as NSString).deletingPathExtension + "（恢复）-\(String(MobileProtocol.hash(bytes).prefix(8))).md" }
        try write(bytes, to: candidate, exclusive: true)
        return candidate
    }

    func write(_ data: Data, to relative: String, exclusive: Bool = false) throws {
        let target = try url(relative)
        try files.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        var error: NSError?; var failure: Error?
        NSFileCoordinator().coordinate(writingItemAt: target, options: [], error: &error) { coordinated in do { try data.write(to: coordinated, options: exclusive ? .withoutOverwriting : .atomic) } catch { failure = error } }
        if let error { throw error }; if let failure { throw failure }
    }

    /// How many of these files iCloud has not finished uploading, and whether quota stopped it.
    public func uploadStatus(of paths: [String]) throws -> (pending: Int, quotaExceeded: Bool) {
        var pending = 0, quota = false
        for path in paths {
            let file = try url(path)
            guard files.fileExists(atPath: file.path) else { continue }
            let values = try file.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemIsUploadedKey, .ubiquitousItemUploadingErrorKey])
            guard values.isUbiquitousItem == true, values.ubiquitousItemIsUploaded != true else { continue }
            pending += 1
            if let error = values.ubiquitousItemUploadingError { quota = quota || MobileProtocol.isCloudQuotaError(error) }
        }
        return (pending, quota)
    }
}
