import SwiftUI
import TWHCore
import Speech
import LocalAuthentication
import UserNotifications
import MessageUI

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @AppStorage("language.interface") private var interface = "system"
    var body: some View {
        // Recompute the retained parent title when its language child changes the preference.
        let _ = interface
        List {
            Section { NavigationLink { LibrarySettingsView() } label: { VStack(alignment: .leading, spacing: 8) { Label(model.active?.base.name ?? MobileL10n.text("知识库"), systemImage: "books.vertical"); Text(MobileL10n.format("%@ 份记录", [String(model.records.count)])).font(.subheadline); Text(phoneSyncStatus(model)).font(.caption).foregroundStyle(.secondary) } } }
            Section { NavigationLink("同步与 iCloud") { SyncSettingsView() }; NavigationLink("语音与输入") { SpeechSettingsView() }; NavigationLink("语言") { LanguageSettingsView() } }
            Section { NavigationLink("隐私与安全") { PrivacySettingsView() }; NavigationLink("通知") { NotificationSettingsView() }; NavigationLink("关于与帮助") { AboutView() }; NavigationLink("系统快捷入口") { SystemEntriesView() } }
        }.navigationTitle(Text(MobileL10n.text("设置"))).navigationBarTitleDisplayMode(.inline).toolbar { Button("完成") { dismiss() } }
    }
}
/// Where the open knowledge base lives, and for one kept on this phone, the way into the shared location.
struct LibrarySettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var moving = false
    private var onThisPhone: Bool { model.active?.library.location == .device }
    var body: some View { Form {
        Section("当前知识库") {
            if let active = model.active {
                LabeledContent("名称", value: active.base.name)
                LabeledContent("位置", value: MobileL10n.text(onThisPhone ? "仅这台 iPhone" : "iCloud 共享位置"))
                LabeledContent("文件夹", value: active.library.directory)
                LabeledContent("生活记录位置", value: active.base.sourcesPath)
            }
            Text("这里可以记录和阅读，也可以新建知识库。整理、重命名和 Wiki 构建请在 Mac 上进行。").font(.footnote).foregroundStyle(.secondary)
        }
        if onThisPhone { Section("迁到 iCloud") {
            Text("迁入共享位置后，Mac 上的 The Way Here 就能打开这个知识库，记录通过 iCloud 同步。草稿和最近删除不受影响。").font(.subheadline)
            if model.container == nil {
                Text(MobileL10n.text("iCloud 还没有开启。开启后回到这里迁移。")).foregroundStyle(Theme.orange)
                Button("打开应用系统设置") { openSystemSettings() }
            }
        } }
        Section { NavigationLink("选择其他知识库") { LibrariesView() }; Button("重新查找") { model.perform { try await model.discover() } } }
    }.navigationTitle("知识库").navigationBarTitleDisplayMode(.inline)
    .safeAreaInset(edge: .bottom, spacing: 0) { if onThisPhone && model.container != nil { BottomActionBar {
        Button(MobileL10n.text(moving ? "正在迁移…" : "迁到 iCloud")) { move() }.buttonStyle(PrimaryButton()).disabled(moving || model.refreshing).accessibilityIdentifier("library-move-to-icloud")
    } } }
    }
    private func move() {
        guard !moving else { return }; moving = true
        Task { defer { moving = false }; do { try await model.moveToICloud() } catch { model.error = error.localizedDescription } }
    }
}
struct SyncSettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var refreshing = false
    var body: some View { Form {
        Section("iCloud 状态") {
            Label(phoneSyncStatus(model), systemImage: "icloud").foregroundStyle(model.online && model.container != nil ? Theme.blue : Theme.orange)
            if model.container == nil {
                Text(MobileL10n.text("未发现此 App 的 iCloud 容器。请在系统设置登录 Apple 账号，并为 The Way Here 开启 iCloud Drive。"))
                Button("打开应用系统设置") { openSystemSettings() }
            } else { Text(MobileL10n.text("iCloud Drive 已可用。系统不会向 App 提供 Apple 账号邮箱或完整容量信息。")) }
            Text(MobileL10n.text(model.active?.library.location == .device ? "手机只保存原文。这个知识库只在这台 iPhone 上，迁到 iCloud 后才会送到 Mac。" : "手机只保存原文。iCloud 把它同步到 Mac，整理和 Wiki 构建都在 Mac 上完成。")).font(.footnote).foregroundStyle(.secondary)
            if ProcessInfo.processInfo.isLowPowerModeEnabled { Label("低电量模式可能延后上传", systemImage: "battery.25percent").foregroundStyle(Theme.orange) }
            if let error = model.error { Text(MobileL10n.text(error)).font(.caption).foregroundStyle(.red) }
        }
        Section("等待上传") {
            Text(MobileL10n.format("待上传 %@ 项", [String(model.pendingUploads)]))
            Text("文件交给 iCloud 后由系统继续上传。容量与账号在系统设置 → Apple 账号 → iCloud 中查看。").font(.footnote).foregroundStyle(.secondary)
            if model.quotaExceeded {
                Text("iCloud 空间已满，新记录留在本机，空间释放后自动上传。").foregroundStyle(.red)
                Button("打开应用系统设置") { openSystemSettings() }
            }
        }
    }.navigationTitle("同步与 iCloud").navigationBarTitleDisplayMode(.inline)
    .safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar {
        Button(refreshing || model.refreshing ? MobileL10n.text("检查中…") : MobileL10n.text("立即检查")) { refreshing = true; Task { await model.refresh(); refreshing = false } }
            .buttonStyle(PrimaryButton()).disabled(refreshing || model.refreshing)
    } } }
}
struct SpeechSettingsView: View {
    @AppStorage("speech.language") private var language = "zh-CN"
    @AppStorage("speech.punctuation") private var punctuation = true
    @AppStorage("speech.paragraphs") private var paragraphs = true
    @AppStorage("speech.undo") private var undo = true
    @AppStorage("speech.vocabulary") private var vocabulary = ""
    private var localAvailable: Bool { (language == "auto" ? Locale.preferredLanguages : [language]).contains { SFSpeechRecognizer(locale: Locale(identifier: $0))?.supportsOnDeviceRecognition == true } }
    private var dialects: [String] { SFSpeechRecognizer.supportedLocales().map(\.identifier).filter { $0.hasPrefix("zh") || $0.hasPrefix("yue") }.sorted() }
    var body: some View { Form {
        Section("识别语言") { Picker("识别语言", selection: $language) { Text("自动（跟随系统语言）").tag("auto"); Text("简体中文").tag("zh-CN"); Text("English").tag("en-US"); ForEach(dialects.filter { !["zh-CN", "en-US"].contains($0) }, id: \.self) { value in Text(Locale(identifier: MobileL10n.language).localizedString(forIdentifier: value) ?? value).tag(value) } }
            Label(localAvailable ? MobileL10n.text("当前语言支持本机识别") : MobileL10n.text("本机语言资源尚不可用"), systemImage: localAvailable ? "checkmark.circle" : "exclamationmark.circle").foregroundStyle(localAvailable ? Theme.blue : Theme.orange)
            if !localAvailable { Text("请在系统设置中下载或启用此语言资源，再返回重试。系统不向 App 提供下载百分比；你仍可使用键盘记录。").font(.caption) }
        }
        Section("输入习惯") { Toggle("自动标点", isOn: $punctuation); Toggle("自动分段", isOn: $paragraphs); Toggle("仅本机识别", isOn: .constant(true)).disabled(true); Text("语音识别始终在本机完成。语言资源不可用时提示改用键盘，不会自动切换在线识别；录音本身不会保留。").font(.footnote); Toggle("结束后 3 秒内可撤销", isOn: $undo) }
        Section("识别人名与专有词（每行一个）") { TextEditor(text: $vocabulary).frame(minHeight: 160); Text("这些词仅供本机识别参考，不会改写原始记录。").font(.caption) }
    }.scrollDismissesKeyboard(.interactively).navigationTitle("语音与输入").navigationBarTitleDisplayMode(.inline).onChange(of: vocabulary) { _, _ in
        UserDefaults.standard.set(vocabulary.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.reduce(into: Set<String>()) { $0.insert($1) }.sorted().prefix(100).joined(separator: "\n"), forKey: "speech.contextualVocabulary")
    }.task { UserDefaults.standard.set(vocabulary.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.reduce(into: Set<String>()) { $0.insert($1) }.sorted().prefix(100).joined(separator: "\n"), forKey: "speech.contextualVocabulary") } }
}
struct LanguageSettingsView: View {
    @AppStorage("language.interface") private var interface = "system"
    var body: some View { Form { Picker("界面语言", selection: $interface) { Text("跟随系统").tag("system"); Text("中文").tag("zh-Hans"); Text("English").tag("en") }.accessibilityIdentifier("interface-language-picker"); Text("原始记录的语言保持不变，不会自动翻译。").font(.footnote) }.navigationTitle(Text(MobileL10n.text("语言"))).navigationBarTitleDisplayMode(.inline).environment(\.locale, interface == "system" ? .current : Locale(identifier: interface)).accessibilityElement(children: .contain) }
}
struct PrivacySettingsView: View {
    @EnvironmentObject private var model: AppModel
    @AppStorage("privacy.lock") private var lock = false
    @AppStorage("privacy.hidePreview") private var hide = true
    @AppStorage("privacy.lockMinutes") private var minutes = 0
    @State private var verifying = false
    @State private var pendingLock = false
    @State private var authError = ""
    private var biometrics: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) }
    var body: some View { Form {
        Section("App 锁") {
            Toggle(biometrics ? MobileL10n.text("Face ID / Touch ID 与设备密码") : MobileL10n.text("使用设备密码保护"), isOn: Binding(get: { lock }, set: setLock)).disabled(verifying)
            if verifying { ProgressView("验证身份…") }
            if !authError.isEmpty { Text(MobileL10n.text(authError)).font(.caption).foregroundStyle(.red); Button("重新验证") { setLock(pendingLock) } }
            Picker("重新锁定", selection: $minutes) { Text("立即").tag(0); Text("1 分钟后").tag(1); Text("5 分钟后").tag(5) }; Toggle("切后台隐藏内容预览", isOn: $hide)
            Text("打开或回到前台时验证；系统生物识别失败后可使用设备密码。").font(.caption)
        }
        Section("数据在哪") { Text(MobileL10n.text(model.active?.library.location == .device ? "记录只保存在这台 iPhone 上。迁到 iCloud 后才会与 Mac 上的 The Way Here 共享。这个 App 不连接任何模型服务，也没有自己的服务器。" : "记录只保存在你自己的 iCloud 或这台 iPhone 上，与 Mac 上的 The Way Here 共享。这个 App 不连接任何模型服务，也没有自己的服务器。")).font(.subheadline); Text("草稿和最近删除只留在这台 iPhone。").font(.footnote).foregroundStyle(.secondary) }
        NavigationLink("最近删除 · 保留 30 天") { TrashView() }
        Section("本机诊断") { NavigationLink("预览与分享诊断信息") { DiagnosticsView() }; Text("仅在你选择分享时导出，不自动发送；不包含记录或文件路径。").font(.caption) }
    }.navigationTitle("隐私与安全").navigationBarTitleDisplayMode(.inline) }
    private func setLock(_ value: Bool) { guard !verifying else { return }; pendingLock = value; verifying = true; authError = ""; Task { defer { verifying = false }; do { let context = LAContext(); var error: NSError?; guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { throw MobileError.unavailable("请先在系统设置启用设备密码，再设置 App 锁。") }; if try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: value ? "开启生活记录保护" : "关闭生活记录保护") { lock = value } } catch { authError = error.localizedDescription } } }
}
struct TrashView: View {
    @EnvironmentObject private var model: AppModel
    var body: some View { List {
        Text("在这台 iPhone 上删除的记录保留 30 天，只存在于本机。").font(.footnote)
        ForEach(model.trash) { entry in VStack(alignment: .leading, spacing: 8) { Text(URL(fileURLWithPath: entry.path).lastPathComponent); Text(MobileProtocol.displayTime(entry.deletedAt)).font(.caption); Button("恢复") { model.perform { try await model.restore(entry) } }.frame(minHeight: 44) } }
        if model.trash.isEmpty { EmptyMessage(title: "最近删除是空的", detail: "删除记录会在这里保留 30 天。") }
    }.navigationTitle("最近删除").navigationBarTitleDisplayMode(.inline) }
}
struct NotificationSettingsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("notifications.daily") private var daily = false
    @State private var authorization = UNAuthorizationStatus.notDetermined
    @State private var status = ""
    var body: some View { Form {
        Section("系统通知") {
            if authorization == .denied { Label("系统通知未允许", systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red); Button("去系统设置开启") { openSystemSettings() } }
            else if authorization == .notDetermined { Button("允许系统通知") { Task { await requestPermission() } } }
            else { Label("系统通知已允许", systemImage: "checkmark.circle").foregroundStyle(Theme.blue) }
            if !status.isEmpty { Text(MobileL10n.text(status)).font(.caption).foregroundStyle(.secondary) }
        }
        Section("记录提醒") { Toggle("每天 21:00 提醒我记一笔", isOn: $daily).onChange(of: daily) { _, value in Task { await scheduleDaily(value) } }; Text("默认关闭。提醒由这台 iPhone 安排，你随时可以取消。").font(.caption) }
    }.navigationTitle("通知").navigationBarTitleDisplayMode(.inline).task { await refreshAuthorization() }.onChange(of: scenePhase) { _, value in if value == .active { Task { await refreshAuthorization() } } } }
    private func refreshAuthorization() async { authorization = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus }
    private func requestPermission() async { do { let granted = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]); status = granted ? "已允许通知" : "通知未开启，可前往系统设置修改"; await refreshAuthorization() } catch { status = error.localizedDescription } }
    private func scheduleDaily(_ enabled: Bool) async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["capture.daily"])
        guard enabled else { return }
        if authorization == .notDetermined { await requestPermission() }
        guard daily else { return }
        guard [.authorized, .provisional, .ephemeral].contains(authorization) else { daily = false; status = "请先允许系统通知，再开启记录提醒"; return }
        let content = UNMutableNotificationContent(); content.title = MobileL10n.text("此刻有什么，都可以说说"); content.body = MobileL10n.text("给今天留下一小段自己的话。"); content.userInfo = ["route": "record"]
        do { try await center.add(UNNotificationRequest(identifier: "capture.daily", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: DateComponents(hour: 21), repeats: true))) } catch { daily = false; status = error.localizedDescription }
    }
}
func openSystemSettings() { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } }
struct AboutView: View {
    @State private var feedback = false
    private var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "development" }
    private var build: String { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "—" }
    var body: some View { List {
        Section { Text("The Way Here").font(Theme.serif(28)); Text(MobileL10n.format("版本 %@ · 构建 %@", [version, build])); Text("iOS 17+ · 与 Mac 共享同一个知识库").font(.caption).foregroundStyle(.secondary) }
        Section("帮助与反馈") { Link("使用帮助", destination: URL(string: "https://lihaozhecharlie.github.io/the-way-here/download/support.html")!); Button("反馈与建议") { feedback = true } }
        Section("法律信息") { Link("隐私政策", destination: URL(string: "https://lihaozhecharlie.github.io/the-way-here/download/privacy.html")!); Link("使用条款 · App Store 标准许可", destination: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!); NavigationLink("开源许可") { OpenSourceNoticesView() } }
    }.navigationTitle("关于与帮助").navigationBarTitleDisplayMode(.inline).sheet(isPresented: $feedback) { NavigationStack { FeedbackView() } } }
}
private func mobileDiagnosticText() -> String {
    let info = Bundle.main.infoDictionary ?? [:]
    return "The Way Here iOS diagnostics\nVersion: \(info["CFBundleShortVersionString"] as? String ?? "development") (\(info["CFBundleVersion"] as? String ?? "0"))\nContent manifest: \(ContentManifest.supportedVersion)\nOS: \(ProcessInfo.processInfo.operatingSystemVersionString)\nNo records, account information, or local paths included."
}
struct DiagnosticsView: View {
    var body: some View { List { Section("分享前预览") { Text(mobileDiagnosticText()).font(.system(.caption, design: .monospaced)).textSelection(.enabled) }; ShareLink(item: mobileDiagnosticText()) { Label("分享诊断信息", systemImage: "square.and.arrow.up") }; Text("诊断信息只在你选择分享时导出。截图或补充操作步骤前，请遮盖私人记录。").font(.footnote) }.navigationTitle("本机诊断").navigationBarTitleDisplayMode(.inline) }
}
struct FeedbackView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var includeDiagnostic = false
    @State private var bodyText = ""
    @FocusState private var feedbackFocused: Bool
    @State private var composing = false
    var body: some View { Form {
        Section("反馈与建议") { TextEditor(text: $bodyText).focused($feedbackFocused).frame(minHeight: 160); Text("请描述发生了什么、你原本期待什么。请勿填入私人记录。").font(.caption); LabeledContent("收件人", value: "644730894@qq.com") }
        Toggle("附上无内容诊断", isOn: $includeDiagnostic)
        if includeDiagnostic { Section("诊断预览") { Text(mobileDiagnosticText()).font(.caption).textSelection(.enabled) } }
        if !MFMailComposeViewController.canSendMail() { Text("这台设备尚未配置系统邮件。你可以复制反馈，再用自己的邮箱发送。").font(.caption) }
    }.scrollDismissesKeyboard(.interactively).navigationTitle("反馈与建议").navigationBarTitleDisplayMode(.inline)
    .safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar {
        if MFMailComposeViewController.canSendMail() { Button("撰写邮件") { feedbackFocused = false; composing = true }.buttonStyle(PrimaryButton()) }
        else { Button("复制反馈内容") { feedbackFocused = false; UIPasteboard.general.string = bodyText + (includeDiagnostic ? "\n\n" + mobileDiagnosticText() : "") }.buttonStyle(PrimaryButton()); Link("用邮件 App 联系支持", destination: URL(string: "mailto:644730894@qq.com")!).frame(minHeight: 44) }
    } }.toolbar { Button("取消") { dismiss() } }.sheet(isPresented: $composing) { NativeFeedbackMail(bodyText: bodyText, diagnostic: includeDiagnostic ? mobileDiagnosticText() : nil) } }
}
private struct NativeFeedbackMail: UIViewControllerRepresentable {
    var bodyText: String; var diagnostic: String?
    @Environment(\.dismiss) private var dismiss
    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate { var dismiss: () -> Void; init(dismiss: @escaping () -> Void) { self.dismiss = dismiss }; func mailComposeController(_ controller: MFMailComposeViewController, didFinishWith result: MFMailComposeResult, error: Error?) { dismiss() } }
    func makeCoordinator() -> Coordinator { Coordinator { dismiss() } }
    func makeUIViewController(context: Context) -> MFMailComposeViewController { let controller = MFMailComposeViewController(); controller.mailComposeDelegate = context.coordinator; controller.setToRecipients(["644730894@qq.com"]); controller.setSubject("The Way Here iPhone feedback"); controller.setMessageBody(bodyText, isHTML: false); if let diagnostic { controller.addAttachmentData(Data(diagnostic.utf8), mimeType: "text/plain", fileName: "The-Way-Here-diagnostics.txt") }; return controller }
    func updateUIViewController(_ uiViewController: MFMailComposeViewController, context: Context) {}
}
struct OpenSourceNoticesView: View {
    private var license: String { guard let url = Bundle.main.url(forResource: "IOSLegalNotices", withExtension: "json"), let data = try? Data(contentsOf: url), let values = try? JSONDecoder().decode([String: String].self, from: data) else { return "MIT License — the-way-here contributors. See the project repository for the complete license." }; return values["license"] ?? "" }
    var body: some View { ScrollView { Text(license).font(.caption).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding() }.navigationTitle("开源许可").navigationBarTitleDisplayMode(.inline) }
}
struct SystemEntriesView: View {
    @State private var instructions = false
    private var actionButtonSupported: Bool { var system = utsname(); uname(&system); let identifier = withUnsafePointer(to: &system.machine) { $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) } }; guard identifier.hasPrefix("iPhone"), let model = Int(identifier.dropFirst(6).split(separator: ",").first ?? "") else { return false }; if model > 16 { return true }; return identifier == "iPhone16,1" || identifier == "iPhone16,2" }
    var body: some View { List {
        if actionButtonSupported { Section("Action Button") { Label("将操作按钮绑定到“说一段”", systemImage: "button.programmable"); Button("查看设置步骤") { instructions = true }; Text("系统设置 → 操作按钮 → 快捷指令 → 说一段。").font(.caption) } }
        Section("快捷指令与 Siri") { Label("说一段、写一段", systemImage: "waveform"); Text("在快捷指令 App 中添加 The Way Here 动作，也可以用 Siri 运行命名后的快捷指令。").font(.caption); Text("试试：“嘿 Siri，在 The Way Here 记一笔”。").font(.caption) }
        Section("小组件与控制中心") { Label("锁屏与主屏：说一段、写一段", systemImage: "rectangle.grid.2x2"); if #available(iOS 18.0, *) { Text("打开控制中心 → 添加控制 → The Way Here → 说一段。").font(.caption) } else { Text("控制中心控件需要 iOS 18；你可以使用锁屏或主屏小组件。").font(.caption) } }
        Section("实时活动与分享") { Text("录音实时活动显示本机录音状态，点按返回 App。"); Text("从其他 App 的系统分享面板选择 The Way Here，分享的文字会直接存进当前知识库。") }
    }.navigationTitle("系统快捷入口").navigationBarTitleDisplayMode(.inline).sheet(isPresented: $instructions) { NavigationStack { List { Label("按住机身左侧的操作按钮", systemImage: "iphone.gen3.radiowaves.left.and.right"); Text("1. 打开系统设置，选择“操作按钮”。"); Text("2. 滑动至“快捷指令”，点按“选取快捷指令”。"); Text("3. 选择 The Way Here 的“说一段”。"); Button("打开应用系统设置") { openSystemSettings() }; Text("iOS 没有公开直达操作按钮设置的链接，请按上方路径选择。").font(.caption) }.navigationTitle("设置操作按钮").navigationBarTitleDisplayMode(.inline).toolbar { Button("完成") { instructions = false } } } } }
}
