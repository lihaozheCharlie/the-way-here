import Foundation
import TWHCore

/// Anonymous content for UI tests. One knowledge base, laid out exactly like the Mac's
/// content folder, placed where the app would look for the iCloud container.
enum UITestFixtures {
    static var speechEnabled: Bool { CommandLine.arguments.contains("--uitest") && ProcessInfo.processInfo.environment["TWH_UI_SPEECH_FIXTURE"] == "transcript" }
    static let libraryDirectory = "Fixture Library"
    static let knowledgeBase = KnowledgeBase(id: "fixture", name: "匿名测试知识库", sourcesPath: "vault/fixture/sources", wikiPath: "vault/fixture/wiki")
    static let opening = " Anonymous speech fixture: these words are simulated for acceptance testing. "

    private static let records: [(folder: String, name: String, body: String)] = [
        ("随手记", "2026-12-10.md", "# 2026-12-10\n\n今天下午在河边走了很久。风不大，水面很平。\n\n回去的路上买了一袋橘子。"),
        ("随手记", "原文 2026-12-09 iPhone-1a2b3c4d.md", "# 2026-12-09 原文\n\n下班路上看到晚霞，想起上次和朋友一起看海。"),
        ("日记", "2026-12-01.md", "# 2026-12-01\n\n把书桌收拾了一下，找出去年的笔记本。"),
        ("日记", "2026-11-20.md", "# 2026-11-20\n\nA quiet morning note kept for anonymous acceptance search."),
    ]

    /// Creates the library once per fixture, so later launches of the same test see what they saved.
    static func install(at root: URL) throws {
        let library = root.appendingPathComponent("Documents/" + libraryDirectory)
        let file = library.appendingPathComponent(ContentManifest.filename)
        guard !FileManager.default.fileExists(atPath: file.path) else { return }
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        let manifest = ContentManifest(formatVersion: ContentManifest.supportedVersion, defaultKnowledgeBase: knowledgeBase.id, knowledgeBases: [knowledgeBase.id: .init(name: knowledgeBase.name, description: "匿名 UI 测试夹具", paths: .init(wiki: knowledgeBase.wikiPath, sources: knowledgeBase.sourcesPath))])
        try MobileProtocol.encoder().encode(manifest).write(to: file, options: .atomic)
        for record in records {
            let target = library.appendingPathComponent(knowledgeBase.recordPath(folder: record.folder, filename: record.name))
            try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(record.body.utf8).write(to: target, options: .withoutOverwriting)
        }
    }
}
