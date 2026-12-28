import SwiftUI
import TWHCore
import UIKit

@main struct TheWayHereApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel()
    @AppStorage("language.interface") private var language = "system"
    @Environment(\.scenePhase) private var scenePhase
    @State private var presentation = SheetPresentationQueue<AppModel.Modal>()
    private var interfaceLocale: Locale { language == "system" ? .current : Locale(identifier: language) }
    var body: some Scene {
        WindowGroup {
            Group {
                if model.invalidAcceptanceConfiguration { InvalidAcceptanceConfigurationView() }
                else if model.locked { AppLockGate() }
                else if model.onboarding { WelcomeView() }
                else if model.active == nil { NavigationStack { LibraryConnectionView() }.modifier(RootToolbar()) }
                else { MobileShell() }
            }
            // Inside the environment below: the alert reads the model from it.
            .modifier(ShellErrorAlert(suppressed: model.presented != nil))
            .environmentObject(model).tint(Theme.blue).preferredColorScheme(.light)
            .task { if !model.locked { await model.bootstrap() } }
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    await model.refresh()
                }
            }
            .onOpenURL(perform: model.handleURL)
            .onReceive(NotificationCenter.default.publisher(for: .init("twh.deepLink"))) { notification in if let url = notification.object as? URL { model.handleURL(url) } }
            // Content is hidden in the app switcher by AppPrivacyShield, which also covers sheets.
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { model.perform { try await model.saveDraft() }; model.enteredBackground() }
                if phase == .active { model.enteredForeground() }
            }
            .onChange(of: model.presented, initial: true) { _, modal in presentation.request(modal) }
            .sheet(item: Binding(get: { presentation.displayed }, set: { value in
                if value == nil {
                    let previous = presentation.displayed
                    if presentation.dismissByUser(), model.presented == previous { model.presented = nil }
                }
            }), onDismiss: { presentation.didDismiss() }) { modal in
                AppModalView(modal: modal).environmentObject(model).environment(\.locale, interfaceLocale).onAppear { presentation.didAppear() }
            }
            .environment(\.locale, interfaceLocale)
        }
    }
}

/// Two entries only: capture here, read what the knowledge base holds.
struct MobileShell: View {
    @EnvironmentObject private var model: AppModel
    @State private var captureMenu = false
    @State private var captureSelection: CaptureQuickAction?
    @State private var captureFrames: [CaptureQuickAction: CGRect] = [:]
    @State private var keyboardVisible = false
    private let tabs = [("此刻", "clock"), ("记录", "book")]
    var body: some View {
        VStack(spacing: 0) {
            if showGlobalStatus { ShellSyncSummary(compact: true).padding(.horizontal).background(Theme.canvas) }
            TabView(selection: $model.selectedTab) {
                NavigationStack { NowView().modifier(RootToolbar()).navigationBarTitleDisplayMode(.inline).toolbar(.hidden, for: .tabBar) }.toolbar(.hidden, for: .tabBar).tag(0)
                NavigationStack { RecordsView().modifier(RootToolbar()).navigationBarTitleDisplayMode(.inline).toolbar(.hidden, for: .tabBar) }.toolbar(.hidden, for: .tabBar).tag(1)
            }
            .toolbar(.hidden, for: .tabBar)
            .id(model.active?.id)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if !keyboardVisible { HStack(spacing: 0) {
                tab(0)
                CaptureTriggerButton(disabled: recordingActive, tap: { choose(.speak) }, begin: { guard !recordingActive else { return }; captureSelection = nil; captureMenu = true }, hover: updateSelection, end: { point in
                    guard let point else { captureMenu = false; return }; updateSelection(point)
                    if let action = captureSelection { choose(action) }
                }).frame(width: 56, height: 56).frame(maxWidth: .infinity)
                tab(1)
            }.padding(.top, 6).padding(.bottom, 2).background(.bar).overlay(alignment: .top) { Divider() } }
        }.background(Theme.canvas)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardVisible = true; captureMenu = false }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardVisible = false }
        .onAppear { model.processPendingURL() }
        .onChange(of: model.active?.id) { _, _ in captureMenu = false }
        .overlay { if captureMenu { CaptureQuickMenu(selected: captureSelection, choose: choose, close: { captureMenu = false }).onPreferenceChange(CaptureActionFrames.self) { captureFrames = $0 }.transition(.opacity) } }
        .overlay(alignment: .bottom) { if let undo = model.recordingUndo { HStack { Text("语音已加入草稿"); Button("撤销") { model.perform { try await model.undoRecording() } } }.font(.footnote).padding(12).background(.regularMaterial, in: Capsule()).padding(.bottom, 70).task(id: undo.expires) { try? await Task.sleep(for: .seconds(3)); if model.recordingUndo?.expires == undo.expires { model.recordingUndo = nil } } } }
        .overlay(alignment: .top) { if let message = model.message { Text(MobileL10n.text(message)).font(.footnote).padding(12).background(Theme.pale, in: Capsule()).padding(.horizontal).padding(.top, 52).onTapGesture { model.message = nil }.task(id: message) { try? await Task.sleep(for: .seconds(4)); if model.message == message { model.message = nil } } } }
    }
    private var recordingActive: Bool { model.presented == .recording || LiveCapture.activity != nil }
    private var showGlobalStatus: Bool { !model.online || model.quotaExceeded }
    private func updateSelection(_ point: CGPoint) { let next = captureFrames.first { $0.value.insetBy(dx: -8, dy: -8).contains(point) }?.key; if next != captureSelection { UISelectionFeedbackGenerator().selectionChanged(); captureSelection = next } }
    private func choose(_ action: CaptureQuickAction) {
        captureMenu = false; captureSelection = nil; guard !recordingActive else { return }
        switch action {
        case .speak: model.presented = .recording
        case .write:
            let library = model.active?.id
            model.perform { try await model.saveDraft(); guard model.active?.id == library else { return }; model.draftText = ""; model.draftId = UUID().uuidString.lowercased(); model.presented = .writing }
        }
    }
    private func tab(_ index: Int) -> some View {
        Button { model.selectedTab = index } label: { VStack(spacing: 4) {
            Image(systemName: tabs[index].1).font(.title3)
            Text(LocalizedStringKey(tabs[index].0)).font(.caption2)
        }.foregroundStyle(model.selectedTab == index ? Theme.blue : .secondary).frame(maxWidth: .infinity, minHeight: 48) }
        .accessibilityLabel(MobileL10n.text(tabs[index].0)).accessibilityIdentifier(index == 0 ? "tab-now" : "tab-records")
        .accessibilityAddTraits(model.selectedTab == index ? .isSelected : [])
    }
}

private struct AppModalView: View {
    @EnvironmentObject private var model: AppModel
    let modal: AppModel.Modal
    var body: some View {
        NavigationStack {
            Group { switch modal {
            case .recording: RecordingView()
            case .writing: WritingView()
            case .history: HistoryView()
            case .libraries: LibrariesView()
            case .settings: SettingsView()
            case .search: SearchView()
            case .folder: FolderPickerView { model.folder = $0 }
            } }.navigationBarTitleDisplayMode(.inline)
        }.modifier(ShellErrorAlert())
    }
}

struct RootToolbar: ViewModifier {
    @EnvironmentObject private var model: AppModel
    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarLeading) { Button { model.presented = .libraries } label: { Image(systemName: "books.vertical").font(.title3).frame(width: 40, height: 40).overlay(alignment: .topTrailing) { Circle().fill(model.quotaExceeded ? .red : model.active != nil ? .green : Theme.orange).frame(width: 7, height: 7).offset(x: -3, y: 3).accessibilityHidden(true) } }.accessibilityLabel("选择知识库").accessibilityValue(model.active?.base.name ?? "") }
            ToolbarItemGroup(placement: .topBarTrailing) { Button("搜索", systemImage: "magnifyingglass") { model.presented = .search }; Button("设置", systemImage: "slider.horizontal.3") { model.presented = .settings } }
        }
    }
}
struct WelcomeView: View {
    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        Spacer(minLength: 24); Image(systemName: "waveform.path").font(.system(size: 56)).foregroundStyle(Theme.blue)
                        Text("把生活说出来，\n慢慢被理解").font(Theme.serif(36)).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("welcome-headline")
                        Text("在生活现场记下来。内容通过你自己的 iCloud 与 Mac 上的 The Way Here 共享。").font(.body).foregroundStyle(.secondary)
                        Label("这里只保存原文，不调用任何模型；整理和构建都在 Mac 上完成。", systemImage: "lock.shield").font(.footnote).foregroundStyle(.secondary)
                        Spacer(minLength: 24)
                        VStack(spacing: 12) {
                            NavigationLink("连接现有知识库") { LibraryConnectionView(finishesOnboarding: true) }.buttonStyle(PrimaryButton()).accessibilityIdentifier("welcome-connect-library")
                            NavigationLink("新建知识库") { NewLibraryView(finishesOnboarding: true) }.buttonStyle(SecondaryButton()).accessibilityIdentifier("welcome-create-library")
                        }
                    }.padding(24).frame(minHeight: geometry.size.height, alignment: .topLeading).accessibilityElement(children: .contain)
                }.background(Theme.canvas.ignoresSafeArea())
            }
        }
    }
}

/// Finds the knowledge bases in the shared location. None to connect is also where a new one is made.
struct LibraryConnectionView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    var finishesOnboarding = false
    @State private var checking = false
    private var status: (title: String, symbol: String) {
        if model.container == nil { return (MobileL10n.text("尚未登录 iCloud 或未开启 iCloud Drive"), "icloud.slash") }
        return model.libraries.isEmpty ? (MobileL10n.text("尚未出现在 iCloud 里"), "icloud") : (MobileL10n.text("找到你的知识库"), "icloud")
    }
    var body: some View {
        Screen {
            Paper {
                if checking { ProgressView("正在查找 Mac 共享的知识库…") }
                else { Label(status.title, systemImage: status.symbol); Text("手机与 Mac 使用同一个 iCloud 容器。在 Mac 上把知识库存进去，这里就会看到它。").font(.subheadline).foregroundStyle(.secondary) }
            }
            ForEach(model.libraries) { located in
                Button {
                    model.perform { if try await model.activate(located) { finish() } }
                } label: {
                    if model.connecting == located.id {
                        HStack(spacing: 8) { ProgressView().tint(.white); Text("正在连接知识库…") }
                    } else {
                        Text(MobileL10n.format("使用 %@", [located.base.name]))
                    }
                }.buttonStyle(PrimaryButton()).disabled(model.connecting != nil).accessibilityIdentifier("connect-" + located.base.id)
            }
            if model.container == nil { Button("打开系统设置登录 iCloud") { openSystemSettings() }.buttonStyle(.bordered) }
            if model.container != nil && model.libraries.isEmpty { Paper {
                Text("还没有出现在 iCloud 里").font(.headline)
                Text("这里会自动重新查找。刚在 Mac 上移过去的话，要等 iCloud 同步，通常几分钟。还没移的话，在 Mac 上打开 The Way Here → 偏好设置 → 存储 → iPhone → 移到 iPhone 共享位置。").font(.subheadline).foregroundStyle(.secondary)
            } }
            if !model.unreadableLibraries.isEmpty { Text(MobileL10n.format("有 %@ 个文件夹的知识库清单无法读取，请在 Mac 上检查。", [String(model.unreadableLibraries.count)])).font(.footnote).foregroundStyle(Theme.orange) }
            // Nothing to connect makes creating the way forward, so it takes the primary style then.
            NavigationLink("新建知识库") { NewLibraryView(finishesOnboarding: finishesOnboarding) }.buttonStyle(model.libraries.isEmpty ? ActionButtonStyle() : ActionButtonStyle(prominent: false)).accessibilityIdentifier("connect-create-library")
            Button("重新查找") { check() }.disabled(checking).frame(maxWidth: .infinity, minHeight: 44).accessibilityIdentifier("library-rescan")
        }.navigationTitle("连接知识库")
        .onAppear { check() }.onChange(of: phase) { _, value in if value == .active { check() } }
        // iCloud brings over what the Mac just moved after a while, so "nothing yet" is not final. Keep looking while this page is open.
        .task {
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(5)) } catch { break }
                guard model.libraries.isEmpty else { break }
                if !checking { await model.bootstrap() }
            }
        }
        .refreshable { await model.bootstrap() }
    }
    private func check() { Task { await lookup() } }
    private func lookup() async { checking = true; await model.bootstrap(); checking = false }
    private func finish() { if finishesOnboarding { model.finishOnboarding() } else { dismiss() } }
}

/// Makes a knowledge base on this phone. With iCloud it lands in the shared location the Mac reads;
/// without, it stays here until it is moved there from Settings.
struct NewLibraryView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var finishesOnboarding = false
    var onCreated: (() -> Void)?
    @State private var name = ""
    @State private var creating = false
    private var onThisPhone: Bool { model.container == nil }
    var body: some View {
        Screen {
            Paper {
                TextField("例如：生活记录", text: $name).accessibilityIdentifier("new-library-name").submitLabel(.done).onSubmit(create).frame(minHeight: 44)
                Text(MobileL10n.text(onThisPhone ? "知识库只保存在这台 iPhone 上。开启 iCloud 后，可以在「设置」里把它迁到 iCloud。" : "知识库保存在 iCloud 共享位置。Mac 上的 The Way Here 打开「新建知识库」，就能看到并打开它。")).font(.subheadline).foregroundStyle(.secondary)
            }
            if onThisPhone { Paper {
                Label("还没有开启 iCloud", systemImage: "icloud.slash").foregroundStyle(Theme.orange)
                Button("去系统设置开启 iCloud") { openSystemSettings() }.buttonStyle(.bordered)
            } }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar {
            Button(MobileL10n.text(creating ? "正在创建…" : onThisPhone ? "在本机新建" : "创建")) { create() }.buttonStyle(PrimaryButton()).disabled(creating || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("new-library-create")
        } }
        .navigationTitle("新建知识库").navigationBarTitleDisplayMode(.inline)
    }
    private func create() {
        guard !creating else { return }; creating = true
        Task {
            defer { creating = false }
            do { try await model.createLibrary(named: name); if finishesOnboarding { model.finishOnboarding() } else if let onCreated { onCreated() } else { dismiss() } } catch { model.error = error.localizedDescription }
        }
    }
}

struct LibrariesView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var switching: String?
    @State private var failure: String?
    var body: some View {
        List {
            if switching != nil { ProgressView("正在切换…") }
            if let failure { Text(MobileL10n.text(failure)).foregroundStyle(.red) }
            ForEach(model.libraries) { located in
                Button { switching = located.id; failure = nil; Task { do { if try await model.activate(located) { switching = nil; dismiss() } else { switching = nil } } catch { switching = nil; failure = MobileL10n.format("切换失败，仍在原知识库：%@", [error.localizedDescription]) } } } label: {
                    HStack { VStack(alignment: .leading) { Text(located.base.name).foregroundStyle(Theme.ink); Text(located.library.location == .device ? MobileL10n.format("%@ · 仅这台 iPhone", [located.library.directory]) : located.library.directory).font(.caption).foregroundStyle(Theme.ink.opacity(0.6)) }; Spacer(); if switching == located.id { ProgressView() } else if model.active?.id == located.id { Image(systemName: "checkmark") } }
                }.disabled(switching != nil || model.refreshing || model.connecting != nil)
            }
            if model.container == nil { Text("尚未连接 iCloud。请在系统设置里登录，并为 The Way Here 开启 iCloud Drive。").font(.footnote).foregroundStyle(Theme.orange) }
            if model.container != nil && model.libraries.isEmpty { Text("尚未出现在 iCloud 里，这里会自动重新查找。在 Mac 上打开 The Way Here → 偏好设置 → 存储 → iPhone → 移到 iPhone 共享位置。").font(.footnote).foregroundStyle(.secondary) }
            if !model.unreadableLibraries.isEmpty { Text(MobileL10n.format("有 %@ 个文件夹的知识库清单无法读取，请在 Mac 上检查。", [String(model.unreadableLibraries.count)])).font(.footnote).foregroundStyle(Theme.orange) }
            NavigationLink("新建知识库") { NewLibraryView(onCreated: { dismiss() }) }.accessibilityIdentifier("libraries-create")
            NavigationLink("连接说明") { LibraryConnectionView() }
            Button("重新查找") { model.perform { try await model.discover() } }
        }.navigationTitle("选择知识库").toolbar { Button("完成") { dismiss() } }.presentationDetents([.medium, .large]).accessibilityElement(children: .contain)
            // Same wait as the connect page: a library iCloud is still delivering appears without tapping "重新查找".
            .task {
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(5)) } catch { break }
                    guard model.libraries.isEmpty else { break }
                    if switching == nil { await model.bootstrap() }
                }
            }
    }
}

struct InvalidAcceptanceConfigurationView: View {
    var body: some View { VStack(spacing: 12) { Image(systemName: "exclamationmark.triangle").font(.largeTitle); Text("Acceptance configuration is invalid."); Text("Real libraries were not opened.").foregroundStyle(.secondary) }.padding() }
}
