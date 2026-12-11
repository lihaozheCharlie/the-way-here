import SwiftUI
import AppIntents
import ActivityKit
import WidgetKit
import TWHCore
import UIKit
import UserNotifications

/// The Live Activity on the Lock Screen and in the Dynamic Island while recording.
@MainActor enum LiveCapture {
    static var activity: Activity<CaptureActivity>?
    static func begin() {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        if let old = activity { Task { await old.end(nil, dismissalPolicy: .immediate) } }
        do { activity = try Activity.request(attributes: CaptureActivity(), content: ActivityContent(state: .init(title: MobileL10n.text("说一段"), stage: MobileL10n.text("本机识别中"), startedAt: Date(), complete: false, elapsed: 0), staleDate: Date().addingTimeInterval(3600)), pushType: nil) } catch { }
    }
    static func update(seconds: Int, paused: Bool) {
        guard let activity else { return }
        let state = CaptureActivity.ContentState(title: MobileL10n.text("说一段"), stage: paused ? MobileL10n.text("已暂停 · 文字已保留") : MobileL10n.text("本机识别中"), startedAt: Date().addingTimeInterval(-Double(seconds)), complete: false, paused: paused, elapsed: seconds)
        Task { await activity.update(ActivityContent(state: state, staleDate: Date().addingTimeInterval(3600))) }
    }
    static func end() {
        guard let activity else { return }; self.activity = nil
        var state = activity.content.state; state.complete = true; state.stage = MobileL10n.text("语音文字已保留")
        Task { await activity.end(ActivityContent(state: state, staleDate: Date().addingTimeInterval(20)), dismissalPolicy: .after(Date().addingTimeInterval(20))) }
    }
}

final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        // The daily reminder is the only notification this app schedules.
        let route = response.notification.request.content.userInfo["route"] as? String
        guard response.actionIdentifier != UNNotificationDismissActionIdentifier, ["record", "write"].contains(route ?? ""), let url = URL(string: "thewayhere://" + route!) else { return }
        UserDefaults.standard.set(url.absoluteString, forKey: "launch.url")
        await MainActor.run { NotificationCenter.default.post(name: .init("twh.deepLink"), object: url) }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }
}

@MainActor enum HomeShortcutDelivery {
    static func deliver(_ shortcut: UIApplicationShortcutItem) {
        // Scene connection can precede SwiftUI's subscribers and bootstrap.
        // Keep the intent until the knowledge base can receive it.
        let raw = shortcut.type.hasPrefix("thewayhere:") ? shortcut.type : "thewayhere://" + shortcut.type
        guard let url = URL(string: raw) else { return }
        if !CommandLine.arguments.contains("--uitest") { UserDefaults.standard.set(raw, forKey: "launch.url") }
        NotificationCenter.default.post(name: .init("twh.deepLink"), object: url)
    }
}
final class HomeShortcutSceneDelegate: NSObject, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        if let shortcut = connectionOptions.shortcutItem { HomeShortcutDelivery.deliver(shortcut) }
    }
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        HomeShortcutDelivery.deliver(shortcutItem)
        completionHandler(true)
    }
}
final class AppDelegate: NSObject, UIApplicationDelegate {
    let notificationDelegate = NotificationDelegate()
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        AppPrivacyShield.shared.install()
        if let shortcut = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem { HomeShortcutDelivery.deliver(shortcut) }
        UNUserNotificationCenter.current().delegate = notificationDelegate
        return true
    }
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = HomeShortcutSceneDelegate.self
        return configuration
    }
    func application(_ application: UIApplication, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        HomeShortcutDelivery.deliver(shortcutItem); completionHandler(true)
    }
}
