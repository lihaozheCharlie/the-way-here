import XCTest
@testable import TWHCore

final class LibraryCreationTests: XCTestCase {
    private let files = FileManager.default
    private func temporary(_ name: String) throws -> URL {
        let directory = files.temporaryDirectory.appendingPathComponent("anonymous-" + name + "-" + UUID().uuidString)
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    /// The Mac lists what sits in the shared location and opens it with its own parser, so the folder
    /// must look exactly like one the Mac made itself.
    func testAKnowledgeBaseMadeHereLiesWhereTheMacLooksAndLaidOutAsTheMacLaysOneOut() throws {
        let shared = try temporary("shared")
        let created = try LibraryCreation.create(named: "  生活记录 ", under: shared, location: .iCloud)
        let base = try XCTUnwrap(created.manifest.bases.first)
        XCTAssertEqual(created.directory, "生活记录"); XCTAssertEqual(created.location, .iCloud)
        XCTAssertEqual(base.name, "生活记录"); XCTAssertTrue(base.id.hasPrefix("iphone-"), base.id)
        XCTAssertEqual(base.sourcesPath, "app/\(base.id)/sources"); XCTAssertEqual(base.wikiPath, "app/\(base.id)/wiki")
        for path in [base.sourcesPath, base.wikiPath] { var isDirectory: ObjCBool = false; XCTAssertTrue(files.fileExists(atPath: created.root.appendingPathComponent(path).path, isDirectory: &isDirectory) && isDirectory.boolValue, path) }
        XCTAssertEqual(created.manifest.defaultKnowledgeBase, base.id)
        try created.manifest.validate()
        XCTAssertEqual(try LibraryDiscovery.scan(under: shared, location: .iCloud).libraries, [created])
        // Nothing Swift-only may be in the file the Mac reads.
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: created.root.appendingPathComponent(ContentManifest.filename))) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["formatVersion", "defaultKnowledgeBase", "knowledgeBases"])
        XCTAssertEqual(json["formatVersion"] as? Int, ContentManifest.supportedVersion)
    }
    func testAFolderNameDropsWhatAFolderNameCannotHoldAndNeverCollides() throws {
        XCTAssertEqual(LibraryCreation.folderName(" 工作/日记:2026 "), "工作 日记 2026")
        XCTAssertEqual(LibraryCreation.folderName("..."), "知识库")
        XCTAssertEqual(LibraryCreation.folderName(String(repeating: "长", count: 80)).count, 60)
        let root = try temporary("names")
        try files.createDirectory(at: root.appendingPathComponent("日记"), withIntermediateDirectories: true)
        XCTAssertEqual(try LibraryDiscovery.scan(under: root, location: .device).libraries, [])
        XCTAssertEqual(try LibraryCreation.create(named: "日记", under: root, location: .device).directory, "日记 2")
        XCTAssertEqual(try LibraryCreation.create(named: "日记", under: root, location: .device).directory, "日记 3")
    }
    func testANameIsRequiredAndBounded() {
        let root = files.temporaryDirectory
        XCTAssertThrowsError(try LibraryCreation.create(named: "  ", under: root, location: .device))
        XCTAssertThrowsError(try LibraryCreation.create(named: String(repeating: "长", count: 41), under: root, location: .device))
        XCTAssertNoThrow(try LibraryCreation.create(named: String(repeating: "长", count: 40), under: try! temporary("bounded"), location: .device))
    }
    func testAMoveToICloudCopiesEveryRecordAndWritesTheManifestLast() async throws {
        let device = try temporary("device"), shared = try temporary("shared")
        let library = try LibraryCreation.create(named: "日记", under: device, location: .device)
        let base = try XCTUnwrap(library.manifest.bases.first)
        let store = try KnowledgeBaseStore(root: library.root, base: base)
        let path = try await store.saveOriginal(text: "A record made before the move", folder: "随手记")
        let moved = try LibraryCreation.copy(library, to: shared)
        XCTAssertEqual(moved.directory, "日记"); XCTAssertEqual(moved.location, .iCloud); XCTAssertEqual(moved.manifest, library.manifest)
        XCTAssertEqual(try LibraryDiscovery.scan(under: shared, location: .iCloud).libraries, [moved])
        let copiedStore = try KnowledgeBaseStore(root: moved.root, base: base)
        let listed = try await copiedStore.recordSummaries(), markdown = try await copiedStore.record(path).markdown, original = try await store.record(path).markdown
        XCTAssertEqual(listed.map(\.path), [path]); XCTAssertEqual(markdown, original)
        // The source is the caller's to remove once the copy opened, and a finished copy is recognised as such.
        XCTAssertTrue(files.fileExists(atPath: library.root.path))
        XCTAssertEqual(try LibraryCreation.copy(library, to: shared), moved)
    }
    func testAMoveNeverWritesOverAnotherLibraryInTheSharedLocation() throws {
        let device = try temporary("device"), shared = try temporary("shared")
        let library = try LibraryCreation.create(named: "日记", under: device, location: .device)
        _ = try LibraryCreation.create(named: "日记", under: shared, location: .iCloud)
        try Data("an interrupted copy".utf8).write(to: shared.appendingPathComponent("另一本"))
        let moved = try LibraryCreation.copy(library, to: shared)
        XCTAssertEqual(moved.directory, "日记 2"); XCTAssertEqual(moved.manifest, library.manifest)
        XCTAssertThrowsError(try LibraryCreation.copy(moved, to: shared))
    }
}
