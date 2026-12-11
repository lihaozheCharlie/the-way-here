import XCTest

/// Real production controls must fit the viewport; existence alone is insufficient.
final class PhoneLayoutAcceptanceTests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false }
    private func launch(large: Bool) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--uitest", "-onboarding.complete", "YES", "-privacy.lock", "NO", "-language.interface", "zh-Hans", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        if large { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryXXXL"] }
        app.launchEnvironment["TWH_UI_TEST_FIXTURE"] = "layout-" + UUID().uuidString.lowercased()
        app.launch(); return app
    }
    /// The control is on screen and whole. The two points give way to the controls that sit flush with a screen edge.
    private func visible(_ element: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), file: file, line: line)
        XCTAssertTrue(element.isHittable, "Control must be hittable without scrolling.", file: file, line: line)
        XCTAssertTrue(app.frame.insetBy(dx: -2, dy: -2).contains(element.frame), "Entire control must fit the visible area: \(element.frame) in \(app.frame)", file: file, line: line)
    }
    private func shot(_ name: String, _ app: XCUIApplication) { let item = XCTAttachment(screenshot: app.screenshot()); item.name = name; item.lifetime = .keepAlways; add(item) }
    func testSaveStaysVisibleAtTheLargestTextSize() {
        let app = launch(large: true)
        let save = app.buttons["capture-save-original"], input = app.textViews["此刻发生了什么"]
        visible(save, in: app); visible(input, in: app)
        visible(app.buttons["central-capture-button"], in: app); visible(app.buttons["tab-now"], in: app); visible(app.buttons["tab-records"], in: app)
        shot("layout-now-xxxl-first-viewport", app)
        input.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        visible(save, in: app)
        shot("layout-now-xxxl-keyboard", app)
    }
    func testWritingEntryKeepsSaveAboveTheKeyboard() {
        let app = launch(large: false)
        let trigger = app.buttons["central-capture-button"]; visible(trigger, in: app); trigger.press(forDuration: 0.6)
        let write = app.buttons.matching(NSPredicate(format: "label == %@", "写一段")).firstMatch
        XCTAssertTrue(write.waitForExistence(timeout: 10)); write.tap()
        XCTAssertTrue(app.textViews["记录正文"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        for label in ["语音", "保存位置"] { visible(app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch, in: app) }
        visible(app.buttons["writing-save"], in: app)
        XCTAssertEqual(app.navigationBars["写一段"].buttons.matching(NSPredicate(format: "label == %@", "完成")).count, 1)
        shot("layout-writing-keyboard", app)
    }
}
