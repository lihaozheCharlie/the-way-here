import UIKit
import UniformTypeIdentifiers
import SwiftUI
import TWHCore

final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let host = UIHostingController(rootView: ShareCaptureView(items: extensionContext?.inputItems as? [NSExtensionItem] ?? [], complete: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }))
        addChild(host); view.addSubview(host.view); host.view.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([host.view.topAnchor.constraint(equalTo: view.topAnchor), host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor), host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor), host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor)]); host.didMove(toParent: self)
    }
}
/// Text and links shared from another app are written straight into the Mac knowledge base,
/// under the phone-record name the Mac builds automatically.
struct ShareCaptureView: View {
    var items: [NSExtensionItem]
    var complete: () -> Void
    @State private var text = ""
    @State private var folder = "随手记"
    @State private var store: KnowledgeBaseStore?
    @State private var error: String?
    @State private var busy = false
    @State private var loading = true
    @State private var saved = false
    private var providers: [NSItemProvider] { items.flatMap { $0.attachments ?? [] } }
    var body: some View {
        NavigationStack { Form {
            if saved { Section { Label("已存入生活记录", systemImage: "checkmark.circle.fill"); Text("iCloud 会把它同步到 Mac，整理和构建在 Mac 上进行。").font(.footnote).foregroundStyle(.secondary); Button("完成") { complete() } } }
            else {
                Section("保存到") {
                    if loading { ProgressView("正在连接知识库…") }
                    else if let store { LabeledContent("知识库", value: store.base.name); TextField("保存文件夹", text: $folder) }
                    else { Text("请先打开 The Way Here 并连接知识库，再从其他 App 分享。").foregroundStyle(.orange) }
                }
                Section("内容") {
                    TextEditor(text: $text).frame(minHeight: 180).accessibilityLabel("分享的文字或链接")
                    Text("只保存你分享的文字和链接，经 iCloud 直接送往 Mac，不经过模型。").font(.footnote)
                }
                if let error { Text(error).foregroundStyle(.red) }
                Button(LocalizedStringKey(busy ? "保存中…" : "存进 The Way Here")) { save() }.disabled(busy || loading || store == nil)
            }
        }.navigationTitle("收进 The Way Here").toolbar { Button("取消") { complete() }.disabled(busy) }.task { await prepare() }.interactiveDismissDisabled(busy) }
    }
    private func prepare() async {
        folder = UserDefaults(suiteName: "group.com.thewayhere.shared")?.string(forKey: "shared.captureFolder") ?? "随手记"
        var parts: [String] = []
        for item in items { for value in [item.attributedTitle?.string, item.attributedContentText?.string].compactMap({ $0 }) where !parts.contains(value) { parts.append(value) } }
        for provider in providers {
            for type in [UTType.url, UTType.plainText] where provider.hasItemConformingToTypeIdentifier(type.identifier) {
                guard let value = try? await provider.loadItem(forTypeIdentifier: type.identifier) else { continue }
                // A file URL points at an attachment this extension no longer accepts.
                let line: String? = if let url = value as? URL { url.isFileURL ? nil : url.absoluteString } else if let string = value as? String { string } else if let data = value as? Data { String(data: data, encoding: .utf8) } else { nil }
                if let line, !line.isEmpty, !parts.contains(where: { $0.contains(line) }) { parts.append(line) }
            }
        }
        text = parts.joined(separator: "\n\n")
        do { store = try await Self.library() } catch { self.error = error.localizedDescription }
        loading = false
    }
    /// The extension only follows what the app last opened, wherever that knowledge base is kept.
    private static func library() async throws -> KnowledgeBaseStore {
        let shared = UserDefaults(suiteName: LibraryLocation.appGroup)
        guard let directory = shared?.string(forKey: "shared.libraryDirectory"), let id = shared?.string(forKey: "shared.knowledgeBaseId"), let location = LibraryLocation(rawValue: shared?.string(forKey: "shared.libraryLocation") ?? "") else { throw MobileError.unavailable("请先打开 The Way Here 并连接知识库，再从其他 App 分享。") }
        let root = await Task.detached(priority: .userInitiated) { location.root }.value
        guard let root else { throw MobileError.unavailable("这台 iPhone 的 iCloud 暂时不可用，请稍后再试。") }
        return try LibraryDiscovery.library(directory: directory, knowledgeBaseId: id, under: root)
    }
    private func save() {
        busy = true; error = nil
        Task { do {
            guard let store else { throw MobileError.unavailable("请先打开 The Way Here 并连接知识库，再从其他 App 分享。") }
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw MobileError.invalidData("没有可保存的内容。") }
            try await store.saveOriginal(text: text, folder: folder)
            busy = false; saved = true
        } catch { self.error = error.localizedDescription; busy = false } }
    }
}
