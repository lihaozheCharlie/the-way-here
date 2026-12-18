import XCTest
@testable import TWHCore

final class KnowledgeBaseStoreTests: XCTestCase {
    private let base = KnowledgeBase(id: "anonymous", name: "匿名测试", sourcesPath: "vault/anonymous/sources", wikiPath: "vault/anonymous/wiki")
    /// The manifest exactly as a Mac writes it into a content folder.
    private let macManifest = """
    {
      "formatVersion": 1,
      "updatedAt": "2026-12-08T15:50:06.707Z",
      "defaultKnowledgeBase": "anonymous",
      "knowledgeBases": {
        "anonymous": {
          "name": "匿名测试",
          "description": "仅保存在本机的个人知识库",
          "paths": { "wiki": "vault/anonymous/wiki", "sources": "vault/anonymous/sources", "rules": "vault/anonymous/rules.json" },
          "validation": { "commands": [] }
        }
      }
    }
    """
    private func temporary(_ name: String) throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("anonymous-" + name + "-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }
    private func library(manifest: String? = nil) throws -> URL {
        let root = try temporary("library")
        try FileManager.default.createDirectory(at: root.appendingPathComponent(base.sourcesPath), withIntermediateDirectories: true)
        if let manifest { try Data(manifest.utf8).write(to: root.appendingPathComponent(ContentManifest.filename)) }
        return root
    }
    private func text(_ bytes: Data) -> String { String(data: bytes, encoding: .utf8) ?? "" }
    /// XCTAssert autoclosures cannot await, so an async failure is collected before it is asserted.
    private func failure(_ body: () async throws -> Void) async -> Error? {
        do { try await body(); return nil } catch { return error }
    }

    func testManifestDecodesWhatTheMacWrites() throws {
        let manifest = try JSONDecoder().decode(ContentManifest.self, from: Data(macManifest.utf8))
        try manifest.validate()
        XCTAssertEqual(manifest.bases, [base])
        XCTAssertEqual(manifest.defaultKnowledgeBase, "anonymous")
    }
    func testDefaultKnowledgeBaseIsListedFirst() throws {
        let data = """
        {"formatVersion":1,"defaultKnowledgeBase":"second","knowledgeBases":{"first":{"name":"甲","paths":{"wiki":"a/wiki","sources":"a/sources"}},"second":{"name":"乙","paths":{"wiki":"b/wiki","sources":"b/sources"}}}}
        """
        let manifest = try JSONDecoder().decode(ContentManifest.self, from: Data(data.utf8))
        XCTAssertEqual(manifest.bases.map(\.id), ["second", "first"])
    }
    func testManifestRejectsNewerVersionsAndUnusableLocations() {
        XCTAssertThrowsError(try ContentManifest(formatVersion: 2, defaultKnowledgeBase: nil, knowledgeBases: [:]).validate())
        XCTAssertThrowsError(try ContentManifest(formatVersion: 0, defaultKnowledgeBase: nil, knowledgeBases: [:]).validate())
        XCTAssertThrowsError(try KnowledgeBase(id: "anonymous", name: "匿名测试", sourcesPath: "vault/sources", wikiPath: "vault/sources/wiki").validate())
        XCTAssertThrowsError(try KnowledgeBase(id: "bad id", name: "匿名测试", sourcesPath: "a", wikiPath: "b").validate())
        XCTAssertThrowsError(try KnowledgeBase(id: "anonymous", name: "", sourcesPath: "a", wikiPath: "b").validate())
        XCTAssertThrowsError(try KnowledgeBase(id: "anonymous", name: "匿名测试", sourcesPath: "/absolute", wikiPath: "b").validate())
    }
    func testOnlyThisPhonesRecordsCarryTheNameTheMacRecognises() {
        XCTAssertTrue(PhoneCapture.isPhoneCapture(PhoneCapture.filename(date: "2026-12-11", id: "abc")))
        for name in ["原文 2026-12-11 ab12cd34.md", "原文 2026-12-11 iPhone-XYZ.md", "日记 2026-12-11 iPhone-ab12cd34.md", "原文 2026-12-11 iPhone-ab12cd34.txt", "原文 2026-13-11 iPhone-ab12cd34.md"] {
            XCTAssertFalse(PhoneCapture.isPhoneCapture(name), name)
        }
        XCTAssertEqual(PhoneCapture.markdown(date: "2026-12-11", text: "今天很好。"), "# 2026-12-11 原文\n\n今天很好。\n")
    }
    func testSavingAppendsWithoutOverwritingAndListingsSkipHiddenAndForeignFiles() async throws {
        let root = try library()
        let store = try KnowledgeBaseStore(root: root, base: base)
        let first = try await store.saveOriginal(text: " 今天很好。 ", folder: "随手记")
        let second = try await store.saveOriginal(text: "今天很好。", folder: "随手记")
        XCTAssertNotEqual(first, second)
        XCTAssertTrue(first.hasPrefix(base.recordPath(folder: "随手记", filename: "原文 " + MobileProtocol.calendarDate() + " iPhone-")))
        let saved = try await store.read(first)
        XCTAssertEqual(text(saved), PhoneCapture.markdown(date: MobileProtocol.calendarDate(), text: "今天很好。"))
        try FileManager.default.createDirectory(at: root.appendingPathComponent(base.sourcesPath + "/.imports"), withIntermediateDirectories: true)
        try Data("外部引用".utf8).write(to: root.appendingPathComponent(base.sourcesPath + "/.imports/batch.md"))
        try Data("附件".utf8).write(to: root.appendingPathComponent(base.recordPath(folder: "随手记", filename: "照片.jpg")))
        try await store.createFolder("日记")
        let macRecord = base.recordPath(folder: "日记", filename: "2026-12-10.md")
        try Data("Mac 写的".utf8).write(to: root.appendingPathComponent(macRecord))
        let listed = try await store.recordSummaries()
        XCTAssertEqual(Set(listed.map(\.path)), [first, second, macRecord])
        XCTAssertTrue(listed.allSatisfy(\.downloaded))
        XCTAssertEqual(listed.filter(\.fromPhone).count, 2)
        XCTAssertEqual(listed.first { $0.path == first }?.folder(in: base), "随手记")
        XCTAssertEqual(listed.first { $0.path == first }?.title, (first as NSString).lastPathComponent.dropLast(3).description)
        // The listing leads with the first sentence of the body, past the heading and any front matter.
        XCTAssertEqual(listed.first { $0.path == first }?.excerpt, "今天很好。")
        try Data("---\ntitle: 旧稿\n---\n\n# 日记\n\n第一句正文。\n".utf8).write(to: root.appendingPathComponent(macRecord))
        let withFrontMatter = try await store.recordSummaries()
        XCTAssertEqual(withFrontMatter.first { $0.path == macRecord }?.excerpt, "第一句正文。")
        XCTAssertTrue(RecordSummary(path: base.sourcesPath + "/日记/2026-12-10 iPhone-conflicted copy.md", modifiedAt: Date(), downloaded: false).isConflictCopy)
        XCTAssertFalse(withFrontMatter.first { $0.path == macRecord }!.fromPhone)
        let blank = await failure { _ = try await store.saveOriginal(text: " \n ", folder: "随手记") }
        let escaping = await failure { _ = try await store.saveOriginal(text: "越界", folder: "../wiki") }
        let hidden = await failure { _ = try await store.saveOriginal(text: "隐藏目录", folder: ".imports") }
        XCTAssertNotNil(blank); XCTAssertNotNil(escaping); XCTAssertNotNil(hidden)
    }
    func testEditingRequiresTheVersionTheEditorOpened() async throws {
        let root = try library()
        let store = try KnowledgeBaseStore(root: root, base: base)
        let path = try await store.saveOriginal(text: "原话", folder: "笔记")
        let opened = try await store.read(path)
        try await store.saveEdit(path: path, expectedHash: MobileProtocol.hash(opened), markdown: "改过的原话")
        let conflict = await failure { try await store.saveEdit(path: path, expectedHash: MobileProtocol.hash(opened), markdown: "iPhone 新版") }
        guard case MobileError.conflict(let copy)? = conflict else { return XCTFail("A stale edit was accepted: \(String(describing: conflict))") }
        XCTAssertTrue(copy.lastPathComponent.contains("conflicted copy"), copy.lastPathComponent)
        XCTAssertEqual(text((try? Data(contentsOf: copy)) ?? Data()), "iPhone 新版")
        let current = try await store.read(path)
        XCTAssertEqual(text(current), "改过的原话")
        let listed = try await store.recordSummaries()
        XCTAssertEqual(listed.filter(\.isConflictCopy).count, 1)
        let wiki = await failure { try await store.saveEdit(path: base.wikiPath + "/page.md", expectedHash: "", markdown: "不可写") }
        let escape = await failure { try await store.saveEdit(path: "../escape.md", expectedHash: "", markdown: "不可写") }
        XCTAssertNotNil(wiki); XCTAssertNotNil(escape)
    }
    func testResolvingAConflictKeepsOrDropsTheCopy() async throws {
        let root = try library()
        let store = try KnowledgeBaseStore(root: root, base: base)
        let path = try await store.saveOriginal(text: "原话", folder: "笔记")
        let opened = try await store.read(path)
        // Another device changed the record after this editor opened it.
        try await store.saveEdit(path: path, expectedHash: MobileProtocol.hash(opened), markdown: "Mac 新版")
        let conflict = await failure { try await store.saveEdit(path: path, expectedHash: MobileProtocol.hash(opened), markdown: "iPhone 新版") }
        guard case MobileError.conflict(let copyURL)? = conflict else { return XCTFail("A stale edit was accepted: \(String(describing: conflict))") }
        let conflictPath = base.recordPath(folder: "笔记", filename: copyURL.lastPathComponent)
        let current = try await store.read(path)
        try await store.resolveConflict(path: path, expectedHash: MobileProtocol.hash(current), markdown: text(current), conflictPath: conflictPath, keepCopy: true)
        XCTAssertTrue(FileManager.default.fileExists(atPath: copyURL.path))
        try await store.resolveConflict(path: path, expectedHash: MobileProtocol.hash(current), markdown: "合并后的原话", conflictPath: conflictPath, keepCopy: false)
        let merged = try await store.read(path)
        XCTAssertEqual(text(merged), "合并后的原话")
        XCTAssertFalse(FileManager.default.fileExists(atPath: copyURL.path))
        let invalid = await failure { try await store.resolveConflict(path: path, expectedHash: "", markdown: "x", conflictPath: path, keepCopy: false) }
        XCTAssertNotNil(invalid)
    }
    func testDeletingKeepsARecoverableCopyOnThisDeviceOnly() async throws {
        let root = try library()
        let store = try KnowledgeBaseStore(root: root, base: base)
        let trash = TrashStore(directory: try temporary("state").appendingPathComponent("Trash"))
        let path = try await store.saveOriginal(text: "误记的一条", folder: "随手记")
        let bytes = try await store.read(path)
        let entry = try await trash.add(path: path, bytes: bytes)
        try await store.remove(path)
        let afterDelete = try await store.recordSummaries()
        XCTAssertTrue(afterDelete.isEmpty)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).map(\.lastPathComponent), ["vault"])
        let restored = try await trash.restore(entry, into: store)
        XCTAssertEqual(restored, path)
        let restoredBytes = try await store.read(path)
        XCTAssertEqual(restoredBytes, bytes)
        let remaining = try await trash.entries()
        XCTAssertTrue(remaining.isEmpty)
        let again = try await trash.add(path: path, bytes: Data("副本".utf8))
        let colliding = try await trash.restore(again, into: store)
        XCTAssertTrue(colliding.hasSuffix("（恢复）.md"))
        let untouched = try await store.read(path)
        XCTAssertEqual(untouched, bytes)
        var expired = try await trash.add(path: path, bytes: bytes)
        expired.deletedAt = MobileProtocol.timestamp(Date().addingTimeInterval(-31 * 86400))
        try MobileProtocol.encoder().encode(expired).write(to: trash.file(expired.id))
        try await trash.purgeExpired()
        let purged = try await trash.entries()
        XCTAssertTrue(purged.isEmpty)
        let tooLate = await failure { _ = try await trash.restore(expired, into: store) }
        XCTAssertNotNil(tooLate)
        XCTAssertFalse(FileManager.default.fileExists(atPath: trash.blob(expired.id).path))
        let escaping = await failure { _ = try await trash.add(path: "../escape", bytes: bytes) }
        XCTAssertNotNil(escaping)
    }
    func testFoldersIncludeEmptyOnesAndAncestorsOfRecordsStillInTheCloud() async throws {
        let store = try KnowledgeBaseStore(root: try library(), base: base)
        try await store.createFolder("日记/2026")
        let local = try await store.folders(containing: [])
        XCTAssertEqual(local, ["日记", "日记/2026"])
        let remote = RecordSummary(path: base.recordPath(folder: "只在云端/新", filename: "记录.md"), modifiedAt: Date(), downloaded: false)
        let folders = try await store.folders(containing: [remote])
        XCTAssertTrue(folders.contains("只在云端") && folders.contains("只在云端/新"))
        let hidden = await failure { try await store.createFolder(".hidden") }
        let escaping = await failure { try await store.createFolder("a/../b") }
        XCTAssertNotNil(hidden); XCTAssertNotNil(escaping)
    }
    func testReadingAMissingRecordFailsInsteadOfHanging() async throws {
        let store = try KnowledgeBaseStore(root: try library(), base: base)
        let started = Date()
        let missing = await failure { _ = try await store.read(base.recordPath(folder: "", filename: "不存在.md")) }
        XCTAssertTrue("\(String(describing: missing))".contains("找不到"), String(describing: missing))
        XCTAssertLessThan(Date().timeIntervalSince(started), 5)
    }
    func testUploadStatusCountsOnlyFilesICloudHasNotTaken() async throws {
        let store = try KnowledgeBaseStore(root: try library(), base: base)
        let path = try await store.saveOriginal(text: "原话", folder: "随手记")
        let status = try await store.uploadStatus(of: [path, base.recordPath(folder: "", filename: "不存在.md")])
        XCTAssertEqual(status.pending, 0)
        XCTAssertFalse(status.quotaExceeded)
    }
    @MainActor func testCloudPathsAreMappedRelativeToEitherSpellingOfTheContainer() throws {
        let root = URL(fileURLWithPath: "/private/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here")
        XCTAssertEqual(KnowledgeBaseStore.contentRelativePath("/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here/vault/anonymous/sources/a.md", root: root), "vault/anonymous/sources/a.md")
        XCTAssertEqual(KnowledgeBaseStore.contentRelativePath("/private/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here/vault.md", root: root), "vault.md")
        XCTAssertNil(KnowledgeBaseStore.contentRelativePath("/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here/../secret.md", root: root))
        XCTAssertNil(KnowledgeBaseStore.contentRelativePath("/var/mobile/Containers/Shared/AppGroup/Other/The Way Here/vault.md", root: root))
        XCTAssertNil(KnowledgeBaseStore.contentRelativePath("/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here", root: root))
        // What iCloud may report beneath the container, under either spelling, and nothing beside it.
        let beneath = CloudMetadata.beneath(root)
        for inside in ["/private/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here/vault.md", "/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here/vault.md"] {
            XCTAssertTrue(beneath.evaluate(with: [NSMetadataItemPathKey: inside]), inside)
        }
        for outside in ["/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here", "/var/mobile/Containers/Shared/AppGroup/Other/The Way Here/vault.md", "/private/var/mobile/Containers/Shared/AppGroup/Anonymous/The Way Here Old/vault.md"] {
            XCTAssertFalse(beneath.evaluate(with: [NSMetadataItemPathKey: outside]), outside)
        }
    }
    func testDiscoveryFindsOnlyFoldersWithAReadableMacManifest() async throws {
        let container = try temporary("container")
        let shared = container.appendingPathComponent("The Way Here")
        try FileManager.default.createDirectory(at: shared, withIntermediateDirectories: true)
        try Data(macManifest.utf8).write(to: shared.appendingPathComponent(ContentManifest.filename))
        for name in ["NotALibrary", "Broken", ".Hidden"] { try FileManager.default.createDirectory(at: container.appendingPathComponent(name), withIntermediateDirectories: true) }
        try Data("not json".utf8).write(to: container.appendingPathComponent("Broken/" + ContentManifest.filename))
        try Data(macManifest.utf8).write(to: container.appendingPathComponent(".Hidden/" + ContentManifest.filename))
        let scan = try LibraryDiscovery.scan(under: container, location: .iCloud)
        XCTAssertEqual(scan.libraries.map(\.directory), ["The Way Here"])
        XCTAssertEqual(scan.libraries.map(\.location), [.iCloud])
        XCTAssertEqual(scan.problems, ["Broken"])
        XCTAssertEqual(scan.libraries.first?.manifest.bases, [base])
        let store = try KnowledgeBaseStore(root: try XCTUnwrap(scan.libraries.first?.root), base: base)
        let found = try await store.manifest()
        XCTAssertEqual(found, try JSONDecoder().decode(ContentManifest.self, from: Data(macManifest.utf8)))
        try FileManager.default.removeItem(at: shared.appendingPathComponent(ContentManifest.filename))
        let gone = await failure { _ = try await store.manifest() }
        XCTAssertNotNil(gone)
        let absent = try LibraryDiscovery.scan(under: container.appendingPathComponent("absent"), location: .iCloud)
        XCTAssertTrue(absent.libraries.isEmpty)
    }
    func testTheShareExtensionOpensTheLibraryTheAppLastOpened() throws {
        let container = try temporary("container")
        let documents = container.appendingPathComponent("Documents"), shared = documents.appendingPathComponent("The Way Here")
        try FileManager.default.createDirectory(at: shared, withIntermediateDirectories: true)
        try Data(macManifest.utf8).write(to: shared.appendingPathComponent(ContentManifest.filename))
        // The Mac's folder name has spaces. It is one folder name, not an id.
        let store = try LibraryDiscovery.library(directory: "The Way Here", knowledgeBaseId: "anonymous", under: documents)
        XCTAssertEqual(store.base, base)
        for (directory, id) in [("", "anonymous"), ("..", "anonymous"), ("Other", "anonymous"), ("The Way Here", "missing"), ("The Way Here", "bad id")] {
            XCTAssertThrowsError(try LibraryDiscovery.library(directory: directory, knowledgeBaseId: id, under: documents), "\(directory) / \(id)")
        }
    }
    func testHistoryStaysOnThisPhoneAndInsideItsKnowledgeBase() async throws {
        let directory = try temporary("state").appendingPathComponent("History")
        let history = try CaptureHistoryStore(directory: directory, knowledgeBaseId: base.id)
        var draft = Draft(knowledgeBaseId: base.id, text: "草稿")
        try await history.save(draft)
        draft.text = "改过的草稿"
        try await history.save(draft)
        let saved = try await history.drafts()
        XCTAssertEqual(saved.map(\.text), ["改过的草稿"])
        let foreign = await failure { try await history.save(Draft(knowledgeBaseId: "other", text: "不可串库")) }
        XCTAssertNotNil(foreign)
        let other = try await CaptureHistoryStore(directory: directory, knowledgeBaseId: "other").drafts()
        XCTAssertTrue(other.isEmpty)
        XCTAssertThrowsError(try CaptureHistoryStore(directory: directory, knowledgeBaseId: "bad id"))
        try await history.remove(id: draft.id)
        let removed = try await history.drafts()
        XCTAssertTrue(removed.isEmpty)
    }
}
