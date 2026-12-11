import Foundation
import AppIntents

enum CaptureAction: String, AppEnum {
    case speak, write
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "记录入口")
    static var caseDisplayRepresentations: [CaptureAction: DisplayRepresentation] = [.speak: "说一段", .write: "写一段"]
    var route: String { switch self { case .speak: return "record"; case .write: return "write" } }
}
struct OpenCaptureIntent: AppIntent {
    static var title: LocalizedStringResource = "在 The Way Here 记一笔"
    static var openAppWhenRun = true
    @Parameter(title: "方式", default: .speak) var action: CaptureAction
    init() {}
    init(_ action: CaptureAction) { self.action = action }
    func perform() async throws -> some IntentResult {
        let route = "thewayhere://\(action.route)"
        UserDefaults(suiteName: "group.com.thewayhere.shared")?.set(route, forKey: "intent.pendingURL")
        await MainActor.run { NotificationCenter.default.post(name: .init("twh.deepLink"), object: URL(string: route)) }
        return .result()
    }
}
struct CaptureShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: OpenCaptureIntent(.speak), phrases: ["在 \(.applicationName) 记一笔", "用 \(.applicationName) 说一段"], shortTitle: "说一段", systemImageName: "mic")
        AppShortcut(intent: OpenCaptureIntent(.write), phrases: ["用 \(.applicationName) 写一段"], shortTitle: "写一段", systemImageName: "square.and.pencil")
    }
}

enum RecordingCommand: String, AppEnum {
    case pause, resume, finish
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "录音控制")
    static var caseDisplayRepresentations: [RecordingCommand: DisplayRepresentation] = [.pause: "暂停录音", .resume: "继续录音", .finish: "完成录音"]
}
struct RecordingCommandIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "控制当前录音"
    static var openAppWhenRun = false
    @Parameter(title: "动作", default: .finish) var command: RecordingCommand
    init() {}
    init(_ command: RecordingCommand) { self.command = command }
    @MainActor func perform() async throws -> some IntentResult {
        // The app is recording while this runs, so the notification finds its observer.
        NotificationCenter.default.post(name: .init("twh.recordingControl"), object: command.rawValue)
        return .result()
    }
}
