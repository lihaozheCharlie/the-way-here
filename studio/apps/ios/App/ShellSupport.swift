import SwiftUI
import TWHCore
import LocalAuthentication
import UIKit

/// The lock surface never displays cached record titles, previews, or knowledge base names.
struct AppLockGate: View {
    @EnvironmentObject private var model: AppModel
    @State private var verifying = false
    @State private var failures = 0
    @State private var failure = ""
    @State private var attempted = false
    private var biometricName: String {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return MobileL10n.text("使用设备密码") }
        return context.biometryType == .faceID ? MobileL10n.text("使用 Face ID") : context.biometryType == .touchID ? MobileL10n.text("使用 Touch ID") : MobileL10n.text("验证身份")
    }
    var body: some View { VStack(spacing: 24) {
        Spacer()
        Image(systemName: "lock.shield.fill").font(.system(size: 64)).foregroundStyle(Theme.blue).accessibilityHidden(true)
        Text("The Way Here 已锁定").font(Theme.serif(26))
        Text("验证后才会打开你的私人记录。").font(.subheadline).foregroundStyle(.secondary)
        if verifying { ProgressView("正在验证身份…") }
        else { Button(failures >= 3 ? MobileL10n.text("使用设备密码继续") : biometricName) { authenticate() }.buttonStyle(PrimaryButton()).accessibilityIdentifier("unlock-records") }
        if !failure.isEmpty { Text(MobileL10n.text(failure)).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center) }
        if failures >= 3 { Text("连续验证失败。请在系统验证窗口选择设备密码；若仍无法验证，请检查设备密码设置后重试。").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center) }
        Spacer()
    }.padding(28).frame(maxWidth: .infinity, maxHeight: .infinity).background(.regularMaterial)
    .task { guard !attempted else { return }; attempted = true; authenticate() } }
    private func authenticate() {
        guard !verifying, model.locked else { return }; verifying = true; failure = ""; model.error = nil
        Task { await model.unlock(); verifying = false
            if model.locked { failures += 1; failure = model.error ?? MobileL10n.text("验证未完成，请重试。"); model.error = nil }
        }
    }
}

/// iCloud does the syncing; the phone only hands files to it and reports what is still waiting.
@MainActor func phoneSyncStatus(_ model: AppModel) -> LocalizedStringKey {
    if model.active?.library.location == .device { return "只在这台 iPhone · 可在设置里迁到 iCloud" }
    if model.container == nil { return "尚未连接 iCloud" }
    if !model.online { return "离线 · 新记录会在这台 iPhone 等待" }
    if model.quotaExceeded { return "iCloud 空间不足 · 原文仍在本机" }
    if model.pendingUploads > 0 { return "有记录等待 iCloud 上传" }
    if model.refreshing { return "正在与 iCloud 核对" }
    return "已交给 iCloud · 同步由系统继续"
}

struct ShellSyncSummary: View {
    @EnvironmentObject private var model: AppModel
    var compact = false
    @State private var details = false
    private var color: Color { model.quotaExceeded ? .red : !model.online || model.container == nil ? Theme.orange : .secondary }
    var body: some View { Button { details = true } label: { VStack(alignment: .leading, spacing: 5) {
        HStack(spacing: 7) {
            Image(systemName: model.quotaExceeded ? "icloud.slash" : model.container == nil ? "icloud.and.arrow.down" : model.online ? "icloud" : "wifi.slash")
            Text(phoneSyncStatus(model))
            Spacer(minLength: 8)
            if model.refreshing { ProgressView().controlSize(.small) } else { Image(systemName: "chevron.right").font(.caption2) }
        }
        if !compact, model.pendingUploads > 0 { Text(MobileL10n.format("%@ 条记录还在本机，联网后自动上传", [String(model.pendingUploads)])) }
    }.font(.caption).foregroundStyle(color).padding(.vertical, 5).frame(minHeight: 36).multilineTextAlignment(.leading) }.buttonStyle(.plain).accessibilityLabel("查看 iCloud 同步状态").accessibilityValue(Text(phoneSyncStatus(model)))
    .sheet(isPresented: $details) { NavigationStack { SyncSettingsView().environmentObject(model) }.toolbar { Button("完成") { details = false } } } }
}
@MainActor func presentShellFeedback(model: AppModel) {
    // Present from the current sheet's host, preserving its draft and navigation stack.
    Task { try? await Task.sleep(for: .milliseconds(300)); guard !model.locked,
        let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first,
        var controller = scene.windows.first(where: \.isKeyWindow)?.rootViewController else { return }
        while let presented = controller.presentedViewController { controller = presented }
        guard !controller.isBeingDismissed else { return }
        controller.present(UIHostingController(rootView: NavigationStack { FeedbackView() }.environmentObject(model)), animated: true)
    }
}

struct ShellErrorDescription {
    let message: String
    var title: String {
        let value = message.lowercased()
        if ["network", "offline", "网络", "联网", "连接", "icloud", "下载"].contains(where: value.contains) { return "暂时没有连接成功" }
        if ["decode", "parse", "utf-8", "解析", "格式", "编码"].contains(where: value.contains) { return "这份内容暂时无法读取" }
        if ["permission", "denied", "授权", "权限"].contains(where: value.contains) { return "需要检查访问权限" }
        return "这一步没有完成"
    }
    func detail(failures: Int) -> String {
        var value = MobileL10n.text(message) + "\n\n" + MobileL10n.text("已有记录不会因这次错误被清空。请保留当前输入，并在原页面重试。")
        if failures >= 3 { value += "\n\n" + MobileL10n.text("已经连续失败 3 次。请查看同步状态；若仍无法恢复，请重启 App 或反馈问题。") }
        return value
    }
}

/// Recovery for a failed step, wherever the error happened. On a sheet it is present on that
/// sheet, so dismissing an alert never discards the form below it.
struct ShellErrorAlert: ViewModifier {
    @EnvironmentObject private var model: AppModel
    @State private var failures = 0
    /// The window holds back while a sheet is open: the sheet shows the same alert above itself.
    var suppressed = false
    func body(content: Content) -> some View {
        content.onChange(of: model.error) { _, value in if value != nil { failures += 1 } }
            .alert(MobileL10n.text(ShellErrorDescription(message: model.error ?? "").title), isPresented: Binding(get: { model.error != nil && !model.locked && !model.invalidAcceptanceConfiguration && !suppressed }, set: { if !$0 { model.error = nil } })) {
                Button("重新检查") { model.error = nil; Task { await model.refresh(); if model.error == nil { failures = 0 } } }
                Button("反馈问题") { model.error = nil; presentShellFeedback(model: model) }
                Button("知道了", role: .cancel) { model.error = nil }
            } message: { Text(ShellErrorDescription(message: model.error ?? "").detail(failures: failures)) }
    }
}
