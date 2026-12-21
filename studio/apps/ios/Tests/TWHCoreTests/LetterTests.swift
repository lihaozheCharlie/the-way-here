import XCTest
@testable import TWHCore

final class LetterTests: XCTestCase {
    private let base = KnowledgeBase(id: "anonymous", name: "匿名测试", sourcesPath: "vault/anonymous/sources", wikiPath: "vault/anonymous/wiki")
    private let section = "12 近况对话/"
    /// A letter as the build files it: front matter, a first-level heading, the prose, then `## 依据`.
    private let letter = """
    ---
    type: "wiki"
    status: "active"
    Start: 2026-12-10
    end: 2026-12-10
    location: []
    source:
      - "wiki synthesis"
    lens_name: "匿名视角"
    ---

    # 匿名视角：走完那段路再回头

    你说风不大，水面很平。**这句**只是看见。

    回去的路上买了一袋橘子——`一袋`，不是一筐。

    ## 依据

    - [[2026-12-10|2026-12-10]]：河边散步与橘子。
    - [[2026-12-02 晚霞|晚霞]]：想起上次的海。

    > 引用一句原话。
    """
    private func library() throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("anonymous-letters-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }
    /// A wiki page of the fixture, in the section its path names.
    private func page(_ name: String, _ body: String, in root: URL) throws {
        let file = root.appendingPathComponent(base.wikiPath + "/" + name)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(body.utf8).write(to: file)
    }
    private func failure(_ body: () async throws -> Void) async -> Error? {
        do { try await body(); return nil } catch { return error }
    }

    func testLettersAreThePagesOfTheTwelfthSectionWithoutTheOverview() {
        XCTAssertTrue(Letters.isLetter(section + "2001-02-03 一封较早的回信.md"))
        XCTAssertTrue(Letters.isLetter(section + "归档/2001-02-03 一封.md"))
        for page in [section + "近况对话总览.md", "01 个人主线/2001-02-03 页.md", section + "附件.png", "index.md", section + ".草稿.md"] {
            XCTAssertFalse(Letters.isLetter(page), page)
        }
        XCTAssertEqual(Letters.day(in: "2001-02-03 一封较早的回信.md"), "2001-02-03")
        for name in ["近况对话总览.md", "2001-13-02 月份不对.md", "20010203 没有分隔.md", "2001-02-031 多一位.md"] { XCTAssertNil(Letters.day(in: name), name) }
        XCTAssertEqual(Letters.name("2001-02-03 一封较早的回信.md"), "一封较早的回信")
        XCTAssertEqual(Letters.name("2001-02-03.md"), "2001-02-03")
        XCTAssertEqual(Letters.name("近况对话总览.md"), "近况对话总览")
    }

    func testLettersAreListedAsTheMacFiledThemNewestFirstWithoutTheOverview() async throws {
        let root = try library()
        let store = try KnowledgeBaseStore(root: root, base: base)
        // A knowledge base nothing was built into yet has no wiki to read.
        var listed = try await store.letterSummaries()
        XCTAssertTrue(listed.isEmpty)
        try page(section + "2026-12-10 匿名视角：走完那段路再回头.md", letter, in: root)
        try page(section + "2001-02-03 一封较早的回信.md", "---\nend: 2001-02-03\n---\n\n# 另一个标题\n\n第一句正文。\n", in: root)
        try page(section + "2004-05-06 没有正文标题.md", "---\n---\n\n只有一句话。\n", in: root)
        try page(section + "无日期.md", "# 无题\n\n只有一句话。", in: root)
        try page(section + "近况对话总览.md", "# 近况对话总览\n\n## 中心记录\n", in: root)
        try page(section + ".草稿.md", "# 隐藏\n\n不应出现。", in: root)
        try page(section + "附件.txt", "不是回信", in: root)
        try page("01 个人主线/2026-12-10 不是回信.md", "# 不是回信\n\n不应出现。", in: root)
        try FileManager.default.setAttributes([.modificationDate: Calendar.current.date(from: DateComponents(year: 2020, month: 1, day: 2, hour: 12))!], ofItemAtPath: root.appendingPathComponent(base.wikiPath + "/" + section + "无日期.md").path)
        listed = try await store.letterSummaries()
        let filed = { self.base.wikiPath + "/" + self.section + $0 }
        XCTAssertEqual(listed.map(\.path), [filed("2026-12-10 匿名视角：走完那段路再回头.md"), filed("无日期.md"), filed("2004-05-06 没有正文标题.md"), filed("2001-02-03 一封较早的回信.md")])
        XCTAssertEqual(listed.map(\.day), ["2026-12-10", "2020-01-02", "2004-05-06", "2001-02-03"])
        XCTAssertEqual(listed.map(\.year), ["2026", "2020", "2004", "2001"])
        // The heading names a letter once it is on this device; without one, the name after its date does.
        XCTAssertEqual(listed.map(\.title), ["匿名视角：走完那段路再回头", "无题", "没有正文标题", "另一个标题"])
        XCTAssertEqual(listed.first?.excerpt, "你说风不大，水面很平。**这句**只是看见。")
        XCTAssertTrue(listed.allSatisfy(\.downloaded))
        // Letters are wiki pages: they are not records, and nothing in the wiki is changed from here.
        let records = try await store.recordSummaries()
        XCTAssertTrue(records.isEmpty)
        let edit = await failure { _ = try await store.saveEdit(path: listed[0].path, expectedHash: "", markdown: "改写") }
        let remove = await failure { _ = try await store.remove(listed[0].path) }
        XCTAssertNotNil(edit); XCTAssertNotNil(remove)
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent(listed[0].path).path))
    }

    func testALetterIsSplitIntoWhatIsRead() {
        let document = LetterDocument(markdown: letter, named: "走完那段路再回头")
        XCTAssertEqual(document.title, "匿名视角：走完那段路再回头")
        XCTAssertEqual(document.properties["Start"], "2026-12-10")
        XCTAssertEqual(document.properties["end"], "2026-12-10")
        XCTAssertEqual(document.properties["lens_name"], "匿名视角")
        XCTAssertNil(document.properties["source"], "a list is not a plain value")
        XCTAssertEqual(document.blocks, [
            .paragraph("你说风不大，水面很平。**这句**只是看见。"),
            .paragraph("回去的路上买了一袋橘子——`一袋`，不是一筐。"),
            .heading(2, "依据"),
            .bullets(["2026-12-10：河边散步与橘子。", "晚霞：想起上次的海。"]),
            .quote("引用一句原话。"),
        ])
        // A letter without a heading keeps the name it was listed under.
        XCTAssertEqual(LetterDocument(markdown: "---\n---\n\n只有一句话。", named: "名字").title, "名字")
        XCTAssertEqual(LetterDocument(markdown: "# 标题 #\r\n\r\n## 小节\r\n- 甲\r\n  接着甲\r\n- 乙\r\n\r\n***\r\n\r\n最后一段", named: "名字").blocks, [.heading(2, "小节"), .bullets(["甲\n接着甲", "乙"]), .paragraph("最后一段")])
    }

    func testLinksToOtherWikiPagesReadAsTheirWords() {
        XCTAssertEqual(LetterDocument.words("见[[页面#小节|这几个字]]与[[另一页]]。"), "见这几个字与另一页。")
        XCTAssertEqual(LetterDocument.words("没有链接的[[半句"), "没有链接的[[半句")
        XCTAssertEqual(LetterDocument(markdown: letter, named: "名字").spokenText, "匿名视角：走完那段路再回头\n\n你说风不大，水面很平。这句只是看见。\n\n回去的路上买了一袋橘子——一袋，不是一筐。\n\n依据\n\n2026-12-10：河边散步与橘子。\n晚霞：想起上次的海。\n\n引用一句原话。")
    }
}
