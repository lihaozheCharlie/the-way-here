import XCTest
@testable import TWHCore

final class RecordContentTests: XCTestCase {
    /// The filename is the title on this phone; a legacy heading and front matter stay out of sight but survive a save.
    func testLeadingHeadingAndFrontMatterAreHiddenAndPreserved() {
        let source = "---\ntitle: 旧稿\n---\n\n# 日记\n\n第一句正文。\n"
        let record = Record(path: "日记/2026-12-10.md", markdown: source)
        XCTAssertEqual(record.bodyMarkdown, "第一句正文。")
        XCTAssertEqual(record.editableBody, "第一句正文。\n")
        XCTAssertEqual(record.markdown(withBody: record.editableBody), source)
        XCTAssertEqual(record.excerpt, "第一句正文。")
    }
    /// Opening a record that has no heading must not make the editor add one by itself.
    func testARecordWithoutAHeadingKeepsItsBodyVerbatim() {
        let source = "第一句正文。\n\n第二段。\n"
        let record = Record(path: "日记/2026-12-10.md", markdown: source)
        XCTAssertEqual(record.bodyMarkdown, "第一句正文。\n\n第二段。")
        XCTAssertEqual(record.editableBody, source)
        XCTAssertEqual(record.markdown(withBody: record.editableBody), source)
    }
    func testEditingABodyKeepsTheLegacyHeading() {
        let record = Record(path: "随手记/原文 2026-12-25 iPhone-00000000.md", markdown: "# 2026-12-25 原文\n\n旧的话。\n")
        XCTAssertEqual(record.markdown(withBody: "新的话。\n"), "# 2026-12-25 原文\n\n新的话。\n")
        XCTAssertEqual(record.bodyMarkdown, "旧的话。")
    }
    func testSpokenTextDropsMarkdownMarkers() {
        let record = Record(path: "a.md", markdown: "# 标题\n\n今天**很好**，见了[[朋友|老王]]，[链接](https://example.com)。\n\n- 第一项\n- 第二项\n")
        XCTAssertEqual(record.spokenText, "今天很好，见了老王，链接。\n第一项\n第二项")
    }
    func testDisplayTimeFormatsStoredTimestamps() {
        let formatted = MobileProtocol.displayTime("2026-12-25T09:17:02Z", locale: Locale(identifier: "zh_Hans_CN"))
        XCTAssertTrue(formatted.contains("2026"), formatted)
        XCTAssertFalse(formatted.contains("T09"), formatted)
        XCTAssertTrue(formatted.contains(":"), formatted)
        XCTAssertEqual(MobileProtocol.displayTime("not a date"), "not a date")
    }
}
