import Foundation
import CryptoKit

public enum MobileError: LocalizedError {
    case invalidPath, invalidData(String), conflict(URL), unavailable(String)
    public var errorDescription: String? {
        switch self {
        case .invalidPath: return MobileL10n.text("文件位置无效，未写入任何内容。")
        case .invalidData(let reason), .unavailable(let reason): return MobileL10n.text(reason)
        case .conflict: return MobileL10n.text("这份记录已在另一台设备修改。两个版本都已保留，请核对冲突副本。")
        }
    }
}
public enum MobileProtocol {
    public static func validID(_ value: String) -> Bool {
        !value.isEmpty && value.count <= 100 && value.range(of: "^[a-zA-Z0-9_-]+$", options: .regularExpression) != nil
    }
    public static func validPath(_ value: String) -> Bool {
        !value.isEmpty && value.count <= 1000 && !value.hasPrefix("/") && !value.contains("\\") && !value.contains(":") && !value.unicodeScalars.contains { $0.value < 32 } && value.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }
    /// Darwin's fixed /private/var and /var spellings refer to the same system directory.
    /// Foundation can choose differently for an existing file and its directory, and iCloud
    /// metadata may spell a container path unlike the URL the app was handed, so compare
    /// only this normalized alias.
    public static func systemPath(_ path: String) -> String {
        path == "/private/var" || path.hasPrefix("/private/var/") ? String(path.dropFirst("/private".count)) : path
    }
    static func checkedURL(_ relative: String, under root: URL) throws -> URL {
        guard validPath(relative) else { throw MobileError.invalidPath }
        func systemPath(_ url: URL) -> String { MobileProtocol.systemPath(url.path) }
        let target = root.appendingPathComponent(relative)
        guard target.path.hasPrefix(root.path + "/"),
              systemPath(root.resolvingSymlinksInPath()) == systemPath(root),
              systemPath(target.resolvingSymlinksInPath()) == systemPath(target) else { throw MobileError.invalidPath }
        // resolvingSymlinksInPath alone can leave a nonexistent leaf unresolved.
        // Inspect each ancestor explicitly, including broken symlinks.
        var component = root
        for part in relative.split(separator: "/") {
            component.appendPathComponent(String(part))
            if (try? FileManager.default.destinationOfSymbolicLink(atPath: component.path)) != nil { throw MobileError.invalidPath }
        }
        return target
    }
    public static func validSourceFolder(_ value: String) -> Bool {
        validPath(value) && value.split(separator: "/").allSatisfy { !$0.hasPrefix(".") }
    }
    public static func hash(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
    public static func isCloudQuotaError(_ error: Error) -> Bool {
        let value = error as NSError
        if value.domain == NSCocoaErrorDomain && value.code == NSUbiquitousFileNotUploadedDueToQuotaError { return true }
        if let underlying = value.userInfo[NSUnderlyingErrorKey] as? NSError, underlying !== value { return isCloudQuotaError(underlying) }
        return false
    }
    public static func date(_ value: String) -> Date? {
        let basic = ISO8601DateFormatter()
        if let parsed = basic.date(from:value) { return parsed }
        basic.formatOptions = [.withInternetDateTime,.withFractionalSeconds]
        return basic.date(from:value)
    }
    public static func timestamp(_ date: Date = Date()) -> String { ISO8601DateFormatter().string(from: date) }
    public static func displayTime(_ value: String, locale: Locale = Locale(identifier: MobileL10n.language)) -> String {
        guard let date = date(value) else { return value }
        return date.formatted(.dateTime.year().month().day().hour().minute().locale(locale))
    }
    /// The local calendar day, as the Mac names its own captures.
    public static func calendarDate(_ date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian); formatter.locale = Locale(identifier: "en_US_POSIX"); formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
    public static func encoder() -> JSONEncoder { let e = JSONEncoder(); e.outputFormatting = [.prettyPrinted, .sortedKeys]; return e }
}

/// The file a Mac keeps at the root of a content folder so other devices can open the
/// same knowledge base. Same layout as `docs/ARCHITECTURE.md` → 内容根.
public struct ContentManifest: Codable, Equatable, Sendable {
    public static let filename = ".the-way-here.json"
    public static let supportedVersion = 1
    public struct Paths: Codable, Equatable, Sendable {
        public var wiki: String; public var sources: String
        public init(wiki: String, sources: String) { self.wiki = wiki; self.sources = sources }
    }
    public struct Entry: Codable, Equatable, Sendable {
        public var name: String
        public var description: String?
        public var paths: Paths
        public init(name: String, description: String? = nil, paths: Paths) { self.name = name; self.description = description; self.paths = paths }
    }
    public var formatVersion: Int
    public var defaultKnowledgeBase: String?
    public var knowledgeBases: [String: Entry]
    public init(formatVersion: Int, defaultKnowledgeBase: String?, knowledgeBases: [String: Entry]) { self.formatVersion = formatVersion; self.defaultKnowledgeBase = defaultKnowledgeBase; self.knowledgeBases = knowledgeBases }

    /// Nil when the folder holds no manifest, so callers can tell "not a library" apart from a broken one.
    /// A manifest iCloud has not downloaded yet is also nil: it is not ready to be read and must not block.
    public static func read(from root: URL) throws -> ContentManifest? {
        let file = root.appendingPathComponent(filename)
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        if let values = try? file.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey]),
           values.isUbiquitousItem == true,
           values.ubiquitousItemDownloadingStatus == .notDownloaded { return nil }
        return try JSONDecoder().decode(ContentManifest.self, from: Data(contentsOf: file))
    }
    public func validate() throws {
        guard formatVersion == Self.supportedVersion else { throw MobileError.invalidData(formatVersion > Self.supportedVersion ? "Mac 端的知识库清单来自更新的版本，请更新 iPhone App。" : "知识库清单版本无法识别，请在 Mac 上重新打开这个知识库。") }
        for (id, entry) in knowledgeBases {
            guard !entry.name.isEmpty, entry.name.count <= 40 else { throw MobileError.invalidData("知识库清单内容无效，请在 Mac 上检查这个文件夹。") }
            try KnowledgeBase(id: id, name: entry.name, sourcesPath: entry.paths.sources, wikiPath: entry.paths.wiki).validate()
        }
    }
    /// The default knowledge base first, then by name.
    public var bases: [KnowledgeBase] {
        knowledgeBases.map { id, entry in KnowledgeBase(id: id, name: entry.name, sourcesPath: entry.paths.sources, wikiPath: entry.paths.wiki) }
            .sorted { lhs, rhs in
                if lhs.id == defaultKnowledgeBase { return rhs.id != defaultKnowledgeBase }
                if rhs.id == defaultKnowledgeBase { return false }
                return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
            }
    }
}

public struct KnowledgeBase: Identifiable, Equatable, Sendable, Codable {
    public var id: String
    public var name: String
    /// Both paths are relative to the content folder, never to this device.
    public var sourcesPath: String
    public var wikiPath: String
    public init(id: String, name: String, sourcesPath: String, wikiPath: String) { self.id = id; self.name = name; self.sourcesPath = sourcesPath; self.wikiPath = wikiPath }
    public func validate() throws {
        let sources = sourcesPath.lowercased(), wiki = wikiPath.lowercased()
        guard MobileProtocol.validID(id), !name.isEmpty, name.count <= 40, MobileProtocol.validPath(sourcesPath), MobileProtocol.validPath(wikiPath), !sources.hasPrefix(wiki + "/"), !wiki.hasPrefix(sources + "/"), sources != wiki else { throw MobileError.invalidData("知识库位置无法识别，请在 Mac 上检查这个文件夹。") }
    }
    /// A record's path relative to the content folder, for a folder relative to the sources directory.
    public func recordPath(folder: String, filename: String) -> String { sourcesPath + "/" + (folder.isEmpty ? "" : folder + "/") + filename }
    public func folderPath(_ folder: String) -> String { sourcesPath + "/" + folder }
}

/// Where a content folder lives. iCloud's Documents folder is the shared location the Mac reads as well;
/// a device folder stays on this phone until it is moved there.
public enum LibraryLocation: String, Codable, Sendable {
    case iCloud, device
    public static let iCloudContainer = "iCloud.com.thewayhere.shared"
    public static let appGroup = "group.com.thewayhere.shared"
    /// The folder inside the system container whose direct children are content folders.
    public var folder: String { switch self { case .iCloud: return "Documents"; case .device: return "Libraries" } }
    /// The folder whose direct children are content folders, or nil where the system gives no container.
    public var root: URL? { systemContainer()?.appendingPathComponent(folder, isDirectory: true) }
    /// Nil where the system gives no container: no iCloud account here, or no app group.
    public func systemContainer() -> URL? {
        switch self {
        case .iCloud: return FileManager.default.url(forUbiquityContainerIdentifier: Self.iCloudContainer)
        case .device: return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)
        }
    }
}

/// One content folder with everything registered in it. The location says whether the Mac can reach it.
public struct DiscoveredLibrary: Identifiable, Equatable, Sendable {
    /// Resolved on the way in, so one folder compares equal however it was reached (`/var` and `/private/var`).
    public var root: URL
    public var manifest: ContentManifest
    public var location: LibraryLocation
    /// Folder name inside the location's root. Stored as this device's choice, never a stale absolute path.
    public var directory: String { root.lastPathComponent }
    public var id: String { location.rawValue + "/" + directory }
    public init(root: URL, manifest: ContentManifest, location: LibraryLocation) { self.root = root.standardizedFileURL.resolvingSymlinksInPath(); self.manifest = manifest; self.location = location }
}

/// A record written by this phone. The name is what the Mac uses to recognise it and
/// build it automatically, so it is a cross-device contract (see ARCHITECTURE.md → iPhone).
public enum PhoneCapture {
    public static let marker = "iPhone-"
    public static func filename(date: String, id: String) -> String { "原文 \(date) \(marker)\(String(MobileProtocol.hash(Data(id.utf8))).prefix(8)).md" }
    public static func isPhoneCapture(_ filename: String) -> Bool { filename.range(of: "^原文 \\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]) iPhone-[0-9a-f]{8}\\.md$", options: .regularExpression) != nil }
    /// Same shape as the Mac's own “只存原文” records.
    public static func markdown(date: String, text: String) -> String { "# \(date) 原文\n\n\(text)\n" }
}

public struct RecordSummary: Identifiable, Equatable, Sendable {
    public var id: String { path }
    /// Relative to the content folder.
    public var path: String
    public var modifiedAt: Date
    /// False while iCloud still holds the only copy; opening it downloads the record.
    public var downloaded: Bool
    /// The first sentence of the body, for telling records apart in a list. Nil until the file is on this device.
    public var excerpt: String?
    public init(path: String, modifiedAt: Date, downloaded: Bool, excerpt: String? = nil) { self.path = path; self.modifiedAt = modifiedAt; self.downloaded = downloaded; self.excerpt = excerpt }
    public var filename: String { (path as NSString).lastPathComponent }
    public var title: String { (filename as NSString).deletingPathExtension }
    /// Folder relative to the sources directory, empty at its top level.
    public func folder(in base: KnowledgeBase) -> String { String((path as NSString).deletingLastPathComponent.dropFirst(base.sourcesPath.count + 1)) }
    public var fromPhone: Bool { PhoneCapture.isPhoneCapture(filename) }
    /// A copy a sync service or this phone left beside a record changed on two devices.
    public var isConflictCopy: Bool { filename.localizedCaseInsensitiveContains("conflicted copy") || filename.contains("的副本") }
}

public struct Record: Identifiable, Equatable, Sendable {
    public var id: String { path }
    public var path: String
    public var markdown: String
    public var title: String { ((path as NSString).lastPathComponent as NSString).deletingPathExtension }
    public var hash: String { MobileProtocol.hash(Data(markdown.utf8)) }
    /// Front matter and a leading legacy heading are hidden from reading and editing; edits keep them verbatim.
    private static func preservedPrefix(_ markdown: String) -> (prefix: String, body: String) {
        let lines = markdown.components(separatedBy: "\n")
        func logical(_ line: String) -> String { line.hasSuffix("\r") ? String(line.dropLast()) : line }
        var contentStart = 0
        if let first = lines.first, logical(first) == "---", let close = lines.dropFirst().firstIndex(where: { let line = logical($0); return line == "---" || line == "..." }) {
            contentStart = close + 1
        }
        var first = contentStart
        while first < lines.count, logical(lines[first]).trimmingCharacters(in: .whitespaces).isEmpty { first += 1 }
        var end = contentStart
        var hidden = contentStart > 0
        if first < lines.count, logical(lines[first]).hasPrefix("# ") {
            end = first + 1
            while end < lines.count, logical(lines[end]).trimmingCharacters(in: .whitespaces).isEmpty { end += 1 }
            hidden = true
        } else {
            end = first
        }
        guard hidden else { return ("", markdown) }
        return (lines[0..<end].joined(separator: "\n"), lines[end...].joined(separator: "\n"))
    }
    public var editableBody: String { Self.preservedPrefix(markdown).body }
    public func markdown(withBody body: String) -> String {
        let prefix = Self.preservedPrefix(markdown).prefix
        guard !prefix.isEmpty else { return body }
        return body.isEmpty ? prefix : prefix + "\n" + body
    }
    /// Display content only; hashes and edits continue to use the complete source.
    public var bodyMarkdown: String {
        editableBody.replacingOccurrences(of: "\r\n", with: "\n").trimmingCharacters(in: .newlines)
    }
    /// The record without Markdown markers, for reading aloud.
    public var spokenText: String {
        bodyMarkdown.split(separator: "\n").map { raw in
            var line = LetterDocument.words(raw.trimmingCharacters(in: .whitespaces))
            while line.hasPrefix("#") { line.removeFirst() }
            line = line.trimmingCharacters(in: .whitespaces)
            if ["- ", "* ", "+ ", "> "].contains(where: { line.hasPrefix($0) }) { line = String(line.dropFirst(2)) }
            return line
        }.filter { !$0.isEmpty }.joined(separator: "\n")
            .replacingOccurrences(of: "\\[([^\\]]+)\\]\\([^)]*\\)", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "[*`]", with: "", options: .regularExpression)
    }
    public var excerpt: String { String(bodyMarkdown.split(separator: "\n").filter { !$0.hasPrefix("#") }.joined(separator: " ").prefix(160)) }
    public init(path: String, markdown: String) { self.path = path; self.markdown = markdown }
}

public struct Draft: Codable, Identifiable, Equatable, Sendable {
    public var id: String
    public var knowledgeBaseId: String
    public var text: String
    public var folder: String
    public var updatedAt: String
    public var kind: String
    public var status: String?
    public var savedPath: String?
    public init(knowledgeBaseId: String, text: String = "", folder: String = "随手记", kind: String = "text", id: String = UUID().uuidString.lowercased()) { self.id = id; self.knowledgeBaseId = knowledgeBaseId; self.text = text; self.folder = folder; self.kind = kind; updatedAt = MobileProtocol.timestamp() }
}

public struct TrashEntry: Codable, Identifiable, Equatable, Sendable {
    public var id: String; public var path: String; public var deletedAt: String; public var restoredAt: String?; public var purgedAt: String? = nil
    public static let retention: TimeInterval = 30 * 24 * 3600
    public init(id: String, path: String, deletedAt: String) { self.id = id; self.path = path; self.deletedAt = deletedAt }
}
