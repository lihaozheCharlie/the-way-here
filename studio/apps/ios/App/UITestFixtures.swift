import Foundation
import TWHCore

/// Anonymous content for UI tests. One knowledge base, laid out exactly like the Mac's
/// content folder, placed where the app would look for the iCloud container.
enum UITestFixtures {
    static var speechEnabled: Bool { CommandLine.arguments.contains("--uitest") && ProcessInfo.processInfo.environment["TWH_UI_SPEECH_FIXTURE"] == "transcript" }
    static let libraryDirectory = "Fixture Library"
    static let knowledgeBase = KnowledgeBase(id: "fixture", name: "匿名测试知识库", sourcesPath: "app/fixture/sources", wikiPath: "app/fixture/wiki")
    static let opening = " Anonymous speech fixture: these words are simulated for acceptance testing. "

    private static let records: [(folder: String, name: String, body: String)] = [
        ("随手记", "2026-12-10.md", "# 2026-12-10\n\n今天下午在河边走了很久。风不大，水面很平。\n\n回去的路上买了一袋橘子。"),
        ("随手记", "原文 2026-12-09 iPhone-1a2b3c4d.md", "# 2026-12-09 原文\n\n下班路上看到晚霞，想起上次和朋友一起看海。"),
        ("日记", "2026-12-01.md", "# 2026-12-01\n\n把书桌收拾了一下，找出去年的笔记本。"),
        ("日记", "2026-11-20.md", "# 2026-11-20\n\nA quiet morning note kept for anonymous acceptance search."),
    ]
    /// Letters filed as the Mac's build files them, beside the page that only lists them.
    private static let letters: [(name: String, body: String)] = [
        ("近况对话总览.md", "---\ntype: \"wiki\"\n---\n\n# 近况对话总览\n\n## 中心记录\n\n- 2026-12-10｜主题：河边散步｜视角：匿名视角\n"),
        ("2026-12-10 匿名视角：走完那段路再回头.md", """
        ---
        type: "wiki"
        status: "active"
        Start: 2026-12-10
        end: 2026-12-10
        location: []
        source:
          - "wiki synthesis"
        lens_name: "匿名朋友"
        ---

        # 匿名视角：走完那段路再回头

        下午在河边走了很久，风不大，水面很平。你没有顺手给这一天加一句评价，只是写下了看见的东西。

        回去的路上买了一袋橘子。**这一笔**比河本身更值得留意：一段路走完以后，你还是回到了具体的生活里。

        ## 依据

        - [[2026-12-10|2026-12-10]]：河边散步与橘子。
        """),
        ("2026-12-02 匿名视角：书桌和去年的笔记本.md", """
        ---
        type: "wiki"
        status: "active"
        Start: 2026-12-01
        end: 2026-12-02
        source:
          - "wiki synthesis"
        ---

        # 匿名视角：书桌和去年的笔记本

        把书桌收拾了一下，找出去年的笔记本。收拾往往不只是收拾：你在给接下来的日子腾一块地方。

        > 桌面留白，人才愿意坐下来。

        ## 依据

        - [[2026-12-01|2026-12-01]]：书桌与去年的笔记本。
        """),
    ]

    /// iCloud brings over what another device saved only after a while. The library is made as usual, held outside
    /// the stand-in container, and moved into it `after` seconds; the app has to keep looking meanwhile.
    static func arriveLate(at root: URL, into container: URL, after seconds: TimeInterval = 15) throws {
        try install(at: root)
        let holding = root.appendingPathComponent("Holding/" + libraryDirectory, isDirectory: true)
        try FileManager.default.createDirectory(at: holding.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.moveItem(at: root.appendingPathComponent("Documents/" + libraryDirectory), to: holding)
        Task.detached {
            try? await Task.sleep(for: .seconds(seconds))
            try? FileManager.default.moveItem(at: holding, to: container.appendingPathComponent(libraryDirectory, isDirectory: true))
        }
    }

    /// Creates the library once per fixture, so later launches of the same test see what they saved.
    static func install(at root: URL) throws {
        let library = root.appendingPathComponent("Documents/" + libraryDirectory)
        let file = library.appendingPathComponent(ContentManifest.filename)
        guard !FileManager.default.fileExists(atPath: file.path) else { return }
        try FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
        let manifest = ContentManifest(formatVersion: ContentManifest.supportedVersion, defaultKnowledgeBase: knowledgeBase.id, knowledgeBases: [knowledgeBase.id: .init(name: knowledgeBase.name, description: "匿名 UI 测试夹具", paths: .init(wiki: knowledgeBase.wikiPath, sources: knowledgeBase.sourcesPath))])
        try MobileProtocol.encoder().encode(manifest).write(to: file, options: .atomic)
        let pages = records.map { (knowledgeBase.recordPath(folder: $0.folder, filename: $0.name), $0.body) }
            + letters.map { (knowledgeBase.wikiPath + "/" + Letters.section + "近况对话/" + $0.name, $0.body) }
        for (path, body) in pages {
            let target = library.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(body.utf8).write(to: target, options: .withoutOverwriting)
        }
    }
}
