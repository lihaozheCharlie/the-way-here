import XCTest

/// Anonymous, local-only fixtures: a folder stands in for the iCloud container, and no model exists.
final class MobileFlowTests: XCTestCase {
    override func setUp() { super.setUp(); continueAfterFailure = false }
    /// `cloud: "off"` takes the iCloud stand-in away, so the app keeps a new knowledge base on the phone.
    /// `cloud: "late"` leaves the stand-in empty and delivers the library into it a little later, as iCloud does.
    private func launch(_ fixture: String = "flow-" + UUID().uuidString.lowercased(), lock: Bool = false, speech: Bool = false, language: String = "zh-Hans", onboarded: Bool = true, cloud: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--uitest", "-onboarding.complete", onboarded ? "YES" : "NO", "-privacy.lock", lock ? "YES" : "NO", "-language.interface", language, "-AppleLanguages", "(\(language))", "-AppleLocale", language == "en" ? "en_US" : "zh_CN"]
        app.launchEnvironment["TWH_UI_TEST_FIXTURE"] = fixture
        if speech { app.launchEnvironment["TWH_UI_SPEECH_FIXTURE"] = "transcript" }
        if let cloud { app.launchEnvironment["TWH_UI_TEST_CLOUD"] = cloud }
        app.launch(); return app
    }
    /// A row may show `text` as its label or as its value.
    private func shows(_ app: XCUIApplication, _ text: String) -> Bool {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch.waitForExistence(timeout: 15)
    }
    private func contains(_ element: XCUIElement, _ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue((element.value as? String)?.contains(text) == true, "\(element.value ?? "nil") should contain \(text)", file: file, line: line)
    }
    func testCaptureIsSavedAsAPhoneRecordAndSurvivesRestart() {
        let fixture = "capture-" + UUID().uuidString.lowercased(), app = launch(fixture), text = "Anonymous iPhone capture fixture"
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20)); input.tap(); input.typeText(text)
        app.buttons["capture-save-original"].tap()
        XCTAssertTrue(app.staticTexts["已保存原文"].waitForExistence(timeout: 15))
        app.terminate(); app.launch()
        app.buttons["tab-records"].tap()
        // The name is the cross-device contract: the Mac builds exactly these files.
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "record-原文 ", text)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
    }
    func testDraftIsKeptAcrossRelaunchWithoutReachingTheKnowledgeBase() {
        let app = launch(), text = "A draft stays on this phone"
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20)); input.tap(); input.typeText(text)
        app.buttons["暂存"].tap()
        XCTAssertTrue(app.staticTexts["草稿已保留"].waitForExistence(timeout: 10))
        let kept = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        XCTAssertTrue(kept.waitForExistence(timeout: 10))
        app.terminate(); app.launch()
        XCTAssertTrue(input.waitForExistence(timeout: 20))
        XCTAssertTrue(kept.waitForExistence(timeout: 20))
        app.buttons["tab-records"].tap()
        let record = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "record-", text)).firstMatch
        XCTAssertFalse(record.waitForExistence(timeout: 5))
    }
    func testSeveralTemporaryNotesAreSavedTogetherAtTheEndOfTheDay() {
        let app = launch(), first = "Morning note for later", second = "Evening note for later"
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20)); input.tap(); input.typeText(first)
        app.buttons["暂存"].tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", first)).firstMatch.waitForExistence(timeout: 10))
        input.tap(); input.typeText(second)
        app.buttons["暂存"].tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", second)).firstMatch.waitForExistence(timeout: 10))
        let saveAll = app.buttons["save-all-drafts"]
        XCTAssertTrue(saveAll.waitForExistence(timeout: 10)); XCTAssertEqual(saveAll.label, "全部保存（2）")
        saveAll.tap()
        XCTAssertTrue(app.staticTexts["已保存 2 条记录"].waitForExistence(timeout: 15))
        app.buttons["tab-records"].tap()
        for text in [first, second] {
            let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "record-原文 ", text)).firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 20), text)
        }
    }
    func testWritingEntrySavesIntoTheChosenFolder() {
        let app = launch(), text = "Written from the writing entry"
        let expand = app.buttons["展开"]
        XCTAssertTrue(expand.waitForExistence(timeout: 20)); expand.tap()
        let editor = app.textViews["记录正文"]
        XCTAssertTrue(editor.waitForExistence(timeout: 15)); editor.typeText(text)
        app.buttons["writing-save"].tap()
        XCTAssertTrue(app.navigationBars["此刻"].waitForExistence(timeout: 15))
        app.buttons["tab-records"].tap()
        XCTAssertTrue(app.buttons["按文件夹浏览"].waitForExistence(timeout: 15)); app.buttons["按文件夹浏览"].tap()
        let folder = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "随手记")).firstMatch
        XCTAssertTrue(folder.waitForExistence(timeout: 10)); folder.tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "record-原文 ", text)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
    }
    func testReadingAndEditingARecordTheMacWrote() {
        let app = launch(), added = " Edited on the phone."
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any)["record-2026-11-20.md"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20)); row.tap()
        let paragraph = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "quiet morning note")).firstMatch
        XCTAssertTrue(paragraph.waitForExistence(timeout: 15))
        app.buttons["record-edit"].tap()
        let body = app.textViews["record-editor-body"]
        XCTAssertTrue(body.waitForExistence(timeout: 10)); body.tap(); body.typeText(added)
        app.buttons["record-editor-save"].tap()
        XCTAssertTrue(body.waitForNonExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Edited on the phone")).firstMatch.waitForExistence(timeout: 15))
    }
    func testDeletingAMovesTheRecordToRecentlyDeletedAndBack() {
        let app = launch()
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any)["record-2026-12-01.md"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20)); row.tap()
        XCTAssertTrue(app.buttons["record-edit"].waitForExistence(timeout: 15))
        app.buttons["更多"].tap()
        let remove = app.buttons.matching(NSPredicate(format: "label == %@", "删除")).firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout: 5)); remove.tap()
        let confirm = app.buttons.matching(NSPredicate(format: "label == %@", "移到最近删除")).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5)); confirm.tap()
        XCTAssertTrue(row.waitForNonExistence(timeout: 15))
        app.buttons["设置"].tap()
        let privacy = app.buttons.matching(NSPredicate(format: "label == %@", "隐私与安全")).firstMatch
        XCTAssertTrue(privacy.waitForExistence(timeout: 10)); privacy.tap()
        let trash = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "最近删除")).firstMatch
        XCTAssertTrue(trash.waitForExistence(timeout: 10)); trash.tap()
        let restore = app.buttons.matching(NSPredicate(format: "label == %@", "恢复")).firstMatch
        XCTAssertTrue(restore.waitForExistence(timeout: 10)); restore.tap()
        XCTAssertTrue(restore.waitForNonExistence(timeout: 15))
        back(app, to: "隐私与安全"); back(app, to: "设置")
        app.buttons["完成"].firstMatch.tap()
        app.buttons["tab-records"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 15))
    }
    /// The leading navigation-bar button is the system Back control.
    private func back(_ app: XCUIApplication, to title: String, file: StaticString = #filePath, line: UInt = #line) {
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10), file: file, line: line)
    }
    func testSearchFindsARecordAlreadyOnThisPhone() {
        let app = launch()
        XCTAssertTrue(app.buttons["搜索"].waitForExistence(timeout: 20)); app.buttons["搜索"].tap()
        let field = app.textFields["record-search-input"]
        XCTAssertTrue(field.waitForExistence(timeout: 10)); field.tap(); field.typeText("quiet")
        XCTAssertTrue(app.descendants(matching: .any)["search-result-2026-11-20.md"].firstMatch.waitForExistence(timeout: 15))
        app.navigationBars["搜索"].buttons["取消"].tap()
    }
    func testLettersTheMacWroteAreListedAndReadOnly() {
        let app = launch()
        app.buttons["tab-records"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["record-2026-11-20.md"].firstMatch.waitForExistence(timeout: 20))
        // Letters are wiki pages, so the records never list them, and they have their own tab.
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-2026-12-10 ")).firstMatch.exists)
        app.buttons["tab-letters"].tap()
        XCTAssertTrue(app.navigationBars["近况回信"].waitForExistence(timeout: 10))
        let row = app.descendants(matching: .any)["letter-2026-12-10 匿名视角：走完那段路再回头.md"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        // The page that only lists the letters is not one of them.
        XCTAssertFalse(app.descendants(matching: .any)["letter-近况对话总览.md"].firstMatch.exists)
        row.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "加一句评价")).firstMatch.waitForExistence(timeout: 15))
        // Read only: what the Mac wrote is neither edited nor deleted here.
        XCTAssertFalse(app.buttons["record-edit"].exists)
        app.buttons["更多"].tap()
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "删除")).firstMatch.exists)
        // Copying is the way out of the menu, back leads through the letters to the records.
        app.buttons["复制全文"].tap()
        back(app, to: "近况回信")
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        app.buttons["tab-records"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["record-2026-11-20.md"].firstMatch.waitForExistence(timeout: 10))
    }
    func testAKnowledgeBaseWithoutLettersSaysWhereTheyComeFrom() {
        let app = launch("no-letters-" + UUID().uuidString.lowercased(), onboarded: false)
        XCTAssertTrue(app.buttons["welcome-create-library"].waitForExistence(timeout: 20)); app.buttons["welcome-create-library"].tap()
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("Blank pages")
        let make = app.buttons["new-library-create"]
        XCTAssertTrue(make.waitForExistence(timeout: 5)); make.tap()
        XCTAssertTrue(app.buttons["tab-now"].waitForExistence(timeout: 20))
        app.buttons["tab-letters"].tap()
        XCTAssertTrue(app.navigationBars["近况回信"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["还没有回信"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Mac 在构建知识库时写成")).firstMatch.exists)
    }
    func testSettingsAndLibraryPickerOpenFromTheToolbar() {
        let app = launch()
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout: 20)); app.buttons["设置"].tap()
        for title in ["同步与 iCloud", "语音与输入", "语言", "隐私与安全", "通知", "关于与帮助", "系统快捷入口"] {
            XCTAssertTrue(app.buttons[title].waitForExistence(timeout: 10), title)
        }
        app.buttons["完成"].firstMatch.tap()
        let picker = app.buttons["选择知识库"]
        XCTAssertTrue(picker.waitForExistence(timeout: 10)); picker.tap()
        XCTAssertTrue(app.staticTexts["匿名测试知识库"].waitForExistence(timeout: 10))
        app.buttons["完成"].firstMatch.tap()
    }
    func testLockedAppShowsOnlyTheUnlockScreen() {
        let app = launch(lock: true)
        let gate = app.staticTexts["The Way Here 已锁定"]
        XCTAssertTrue(gate.waitForExistence(timeout: 20))
        // Nothing of the library is exposed while locked, whoever is doing the verifying.
        XCTAssertFalse(app.buttons["tab-now"].exists)
        XCTAssertFalse(app.buttons["tab-letters"].exists)
        XCTAssertFalse(app.textViews["此刻发生了什么"].exists)
        // The first attempt is made on arrival. Where the system can refuse it at once, a
        // simulator without a passcode, the button comes back; where the system keeps its own
        // prompt up instead, the gate simply stays. Either way a tap opens nothing.
        let unlock = app.buttons["unlock-records"]
        if unlock.waitForExistence(timeout: 8) {
            unlock.tap()
            XCTAssertTrue(gate.waitForExistence(timeout: 10))
        }
        XCTAssertFalse(app.buttons["tab-now"].exists)
        XCTAssertFalse(app.textViews["此刻发生了什么"].exists)
    }
    func testSpeakEntryFillsTheDraftWithSimulatedSpeech() {
        let app = launch(speech: true)
        let speak = app.buttons["说一段"]
        XCTAssertTrue(speak.waitForExistence(timeout: 20)); speak.tap()
        let transcript = app.textViews["实时识别文字，可修改"]
        XCTAssertTrue(transcript.waitForExistence(timeout: 15)); contains(transcript, "simulated for acceptance")
        app.buttons.matching(NSPredicate(format: "label == %@", "完成")).firstMatch.tap()
        let editor = app.textViews["记录正文"]
        XCTAssertTrue(editor.waitForExistence(timeout: 15)); contains(editor, "simulated for acceptance")
    }
    func testEnglishInterfaceUsesTheTranslatedShell() {
        let app = launch(language: "en")
        XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 20)); app.buttons["Settings"].tap()
        XCTAssertTrue(app.buttons["Sync and iCloud"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Privacy and security"].waitForExistence(timeout: 10))
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Records"].waitForExistence(timeout: 10)); app.buttons["Records"].tap()
        XCTAssertTrue(app.buttons["Browse folders"].waitForExistence(timeout: 10))
    }
    func testTheWelcomePageOffersConnectingAKnowledgeBaseOrMakingANewOne() {
        let app = launch("welcome-" + UUID().uuidString.lowercased(), onboarded: false)
        let connect = app.buttons["welcome-connect-library"], create = app.buttons["welcome-create-library"]
        XCTAssertTrue(connect.waitForExistence(timeout: 20)); XCTAssertEqual(connect.label, "连接现有知识库")
        XCTAssertTrue(create.exists); XCTAssertEqual(create.label, "新建知识库")
        create.tap()
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("Trail notebook")
        let make = app.buttons["new-library-create"]
        XCTAssertTrue(make.waitForExistence(timeout: 5)); XCTAssertEqual(make.label, "创建"); make.tap()
        XCTAssertTrue(app.buttons["tab-now"].waitForExistence(timeout: 20))
        app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.staticTexts["Trail notebook"].waitForExistence(timeout: 10)); XCTAssertTrue(app.staticTexts["匿名测试知识库"].exists)
        app.buttons["完成"].firstMatch.tap()
    }
    func testCreatingALibraryFromThePickerReturnsToTheNewLibrary() {
        let app = launch()
        XCTAssertTrue(app.buttons["选择知识库"].waitForExistence(timeout: 20)); app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.buttons["libraries-create"].waitForExistence(timeout: 10)); app.buttons["libraries-create"].tap()
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("Pocket notes")
        app.buttons["new-library-create"].tap()
        XCTAssertTrue(app.navigationBars["新建知识库"].waitForNonExistence(timeout: 15))
        XCTAssertTrue(app.buttons["选择知识库"].waitForExistence(timeout: 10)); XCTAssertTrue(app.buttons["选择知识库"].isHittable)
        app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.staticTexts["Pocket notes"].waitForExistence(timeout: 10))
        app.buttons["完成"].firstMatch.tap()
    }
    func testANewLibraryTakesAVoiceNoteFromWelcomeToTheRecordsList() {
        let app = launch("new-life-" + UUID().uuidString.lowercased(), speech: true, onboarded: false)
        XCTAssertTrue(app.buttons["welcome-create-library"].waitForExistence(timeout: 20)); app.buttons["welcome-create-library"].tap()
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("生活记录")
        app.buttons["new-library-create"].tap()
        XCTAssertTrue(app.textViews["此刻发生了什么"].waitForExistence(timeout: 20))
        app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.staticTexts["生活记录"].waitForExistence(timeout: 10))
        app.buttons["完成"].firstMatch.tap()
        let speak = app.buttons["说一段"]
        XCTAssertTrue(speak.waitForExistence(timeout: 10)); speak.tap()
        let transcript = app.textViews["实时识别文字，可修改"]
        XCTAssertTrue(transcript.waitForExistence(timeout: 15)); contains(transcript, "simulated for acceptance")
        app.buttons.matching(NSPredicate(format: "label == %@", "完成")).firstMatch.tap()
        let editor = app.textViews["记录正文"]
        XCTAssertTrue(editor.waitForExistence(timeout: 15)); contains(editor, "simulated for acceptance")
        app.buttons["writing-save"].tap()
        XCTAssertTrue(app.textViews["此刻发生了什么"].waitForExistence(timeout: 15))
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "record-原文 ")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
    }
    func testANewEmptyLibraryShowsItsCaptureControlsAndClearsPromptsWhenTyping() {
        let app = launch("empty-" + UUID().uuidString.lowercased(), onboarded: false)
        XCTAssertTrue(app.buttons["welcome-create-library"].waitForExistence(timeout: 20)); app.buttons["welcome-create-library"].tap()
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("空白知识库")
        app.buttons["new-library-create"].tap()
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20))
        let stash = app.buttons["暂存"]
        XCTAssertTrue(stash.waitForExistence(timeout: 10))
        XCTAssertTrue(stash.isHittable, "The capture card actions must fit on the first screen.")
        XCTAssertFalse(stash.isEnabled, "Stashing an empty draft must be disabled.")
        let folder = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "保存到")).firstMatch
        XCTAssertTrue(folder.exists && folder.isEnabled && folder.isHittable)
        let prompt = app.buttons["今天最让我在意的是…"]
        XCTAssertTrue(prompt.exists)
        input.tap(); input.typeText("我自己写的一段")
        XCTAssertTrue(prompt.waitForNonExistence(timeout: 5))
        contains(input, "我自己写的一段")
        XCTAssertTrue(stash.isEnabled)
    }
    func testReadingAndEditingHideTheLegacyHeading() {
        let app = launch()
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any)["record-2026-12-01.md"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20)); row.tap()
        XCTAssertTrue(app.buttons["record-edit"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["2026-12-01"].exists)
        XCTAssertFalse(app.staticTexts["# 2026-12-01"].exists)
        app.buttons["record-edit"].tap()
        let editor = app.textViews["record-editor-body"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        contains(editor, "把书桌收拾了一下，找出去年的笔记本。")
        XCTAssertFalse(((editor.value as? String) ?? "").contains("# "))
        XCTAssertFalse(app.textFields["record-editor-title"].exists)
        app.buttons["record-editor-cancel"].tap()
        XCTAssertTrue(app.navigationBars["阅读"].waitForExistence(timeout: 10))
    }
    func testCancellingARecordingAsksBeforeDiscarding() {
        let app = launch(speech: true)
        let speak = app.buttons["说一段"]
        XCTAssertTrue(speak.waitForExistence(timeout: 20)); speak.tap()
        XCTAssertTrue(app.textViews["实时识别文字，可修改"].waitForExistence(timeout: 15))
        app.buttons["取消"].tap()
        let discard = app.buttons["丢弃这次录音"]
        XCTAssertTrue(discard.waitForExistence(timeout: 10)); discard.tap()
        XCTAssertTrue(app.textViews["此刻发生了什么"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "草稿")).firstMatch.waitForExistence(timeout: 3))
    }
    func testHistoryShowsAReadableTime() {
        let app = launch()
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20)); input.tap(); input.typeText("History time")
        app.buttons["暂存"].tap()
        let history = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "草稿 1")).firstMatch
        XCTAssertTrue(history.waitForExistence(timeout: 10)); history.tap()
        XCTAssertTrue(app.navigationBars["历史记录"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", ".*T[0-9]{2}:[0-9]{2}:[0-9]{2}Z.*")).firstMatch.exists)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "年")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["完成"].firstMatch.tap()
        XCTAssertTrue(app.textViews["此刻发生了什么"].waitForExistence(timeout: 10))
    }
    func testClearingAndRetypingADraftKeepsItRecoverable() {
        let app = launch()
        let expand = app.buttons["展开"]
        XCTAssertTrue(expand.waitForExistence(timeout: 20)); expand.tap()
        let editor = app.textViews["记录正文"]
        XCTAssertTrue(editor.waitForExistence(timeout: 15)); editor.tap(); editor.typeText("First draft")
        XCTAssertTrue(app.staticTexts["草稿已保存"].waitForExistence(timeout: 10))
        editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 12))
        XCTAssertTrue(app.staticTexts["草稿已保存"].waitForExistence(timeout: 10))
        editor.typeText("Second draft")
        XCTAssertTrue(app.staticTexts["草稿已保存"].waitForExistence(timeout: 10))
        app.buttons["完成"].firstMatch.tap()
        let history = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "草稿 1")).firstMatch
        XCTAssertTrue(history.waitForExistence(timeout: 15)); history.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Second draft")).firstMatch.waitForExistence(timeout: 10))
    }
    func testReadingActionsStayInTheMoreMenu() {
        let app = launch()
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any)["record-2026-11-20.md"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20)); row.tap()
        let more = app.buttons["更多"]
        XCTAssertTrue(more.waitForExistence(timeout: 15)); more.tap()
        for title in ["放大字号", "缩小字号", "朗读", "复制全文"] { XCTAssertTrue(app.buttons[title].waitForExistence(timeout: 5), title) }
    }
    func testAKnowledgeBaseMadeWithoutICloudStaysOnThisPhoneUntilItMovesToICloud() {
        let fixture = "device-" + UUID().uuidString.lowercased(), text = "Kept on this phone before the move"
        var app = launch(fixture, cloud: "off")
        let create = app.buttons["connect-create-library"]
        XCTAssertTrue(create.waitForExistence(timeout: 20)); create.tap()
        XCTAssertTrue(app.staticTexts["还没有开启 iCloud"].waitForExistence(timeout: 10)); XCTAssertTrue(app.buttons["去系统设置开启 iCloud"].exists)
        let name = app.textFields["new-library-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap(); name.typeText("Pocket notes")
        let make = app.buttons["new-library-create"]
        XCTAssertTrue(make.waitForExistence(timeout: 5)); XCTAssertEqual(make.label, "在本机新建"); make.tap()
        let input = app.textViews["此刻发生了什么"]
        XCTAssertTrue(input.waitForExistence(timeout: 20)); input.tap(); input.typeText(text)
        app.buttons["capture-save-original"].tap()
        XCTAssertTrue(app.staticTexts["已保存原文"].waitForExistence(timeout: 15))
        app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.staticTexts["Pocket notes · 仅这台 iPhone"].waitForExistence(timeout: 10))
        app.buttons["完成"].firstMatch.tap()
        app.terminate(); app = launch(fixture)
        XCTAssertTrue(app.buttons["设置"].waitForExistence(timeout: 20)); app.buttons["设置"].tap()
        let library = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Pocket notes")).firstMatch
        XCTAssertTrue(library.waitForExistence(timeout: 10)); library.tap()
        XCTAssertTrue(shows(app, "仅这台 iPhone"))
        let move = app.buttons["library-move-to-icloud"]
        XCTAssertTrue(move.waitForExistence(timeout: 10)); move.tap()
        XCTAssertTrue(shows(app, "iCloud 共享位置"))
        app.terminate(); app = launch(fixture)
        app.buttons["tab-records"].tap()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "record-原文 ", text)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        app.buttons["选择知识库"].tap()
        XCTAssertTrue(app.staticTexts["Pocket notes"].waitForExistence(timeout: 10)); XCTAssertFalse(app.staticTexts["Pocket notes · 仅这台 iPhone"].exists)
    }

    /// Connecting from the welcome page opens the library, and the next launch goes straight back into it
    /// instead of asking to connect again.
    func testConnectingFromWelcomeOpensTheLibraryAndKeepsItAfterRelaunch() {
        let fixture = "connect-" + UUID().uuidString.lowercased()
        var app = launch(fixture, onboarded: false)
        let connect = app.buttons["welcome-connect-library"]
        XCTAssertTrue(connect.waitForExistence(timeout: 20)); connect.tap()
        let use = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "使用 ")).firstMatch
        XCTAssertTrue(use.waitForExistence(timeout: 20)); use.tap()
        XCTAssertTrue(app.buttons["tab-now"].waitForExistence(timeout: 20))
        app.terminate(); app = launch(fixture)
        XCTAssertTrue(app.buttons["tab-now"].waitForExistence(timeout: 20))
        XCTAssertFalse(app.navigationBars["连接知识库"].exists)
        XCTAssertFalse(app.buttons["welcome-connect-library"].exists)
    }

    /// iCloud brings over what the Mac just moved only after a while. The page says it is waiting, keeps looking
    /// by itself, and shows the library when it lands; nobody taps "重新查找".
    func testALibraryICloudDeliversLateAppearsWhileTheConnectPageKeepsLooking() {
        let app = launch("late-" + UUID().uuidString.lowercased(), onboarded: false, cloud: "late")
        let connect = app.buttons["welcome-connect-library"]
        XCTAssertTrue(connect.waitForExistence(timeout: 20)); connect.tap()
        let use = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "使用 ")).firstMatch
        XCTAssertTrue(app.staticTexts["还没有出现在 iCloud 里"].waitForExistence(timeout: 20)); XCTAssertFalse(use.exists)
        XCTAssertTrue(use.waitForExistence(timeout: 60))
    }
}
