import SwiftUI
import TWHCore
import AVFoundation
import NaturalLanguage

struct RecordRow: View {
    @EnvironmentObject private var model: AppModel
    var record: RecordSummary
    var showDisclosure = false
    private var symbol: String { record.isConflictCopy ? "exclamationmark.triangle" : model.spoken(record) ? "mic" : record.fromPhone ? "iphone" : "doc.text" }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Image(systemName: symbol).foregroundStyle(record.isConflictCopy ? .red : Theme.blue)
                Text(record.title).font(.body.weight(.medium)).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                if showDisclosure { Spacer(minLength: 0); Image(systemName: "chevron.right").foregroundStyle(.secondary) }
            }
            if let excerpt = record.excerpt { Text(excerpt).font(.subheadline).lineLimit(2).foregroundStyle(.secondary) }
            else if !record.downloaded { Text("尚未下载 · 打开时从 iCloud 获取").font(.caption2).foregroundStyle(.secondary) }
            Text(record.modifiedAt, style: .date).font(.caption).foregroundStyle(.secondary)
        }.padding(.vertical, 6).accessibilityElement(children: .combine)
    }
}

struct RecordsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var deleting: RecordSummary?
    private var records: [RecordSummary] {
        model.records.sorted { a, b in
            if a.isConflictCopy != b.isConflictCopy { return a.isConflictCopy }
            return a.modifiedAt == b.modifiedAt ? a.path < b.path : a.modifiedAt > b.modifiedAt
        }
    }
    private var drafts: [Draft] { model.drafts.filter { model.isCapture($0) && model.captureStatus($0) == "draft" && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
    private var months: [String] { var seen = Set<String>(); return records.map(month).filter { seen.insert($0).inserted } }
    private func month(_ record: RecordSummary) -> String { record.isConflictCopy ? "需要处理的冲突" : record.modifiedAt.formatted(.dateTime.year().month(.wide).locale(Locale(identifier: MobileL10n.language))) }
    var body: some View {
        List {
            ShellSyncSummary()
            NavigationLink { FolderBrowserView() } label: { Label("按文件夹浏览", systemImage: "folder") }
            NavigationLink { LettersView() } label: { HStack { Label("近况回信", systemImage: "envelope"); Spacer(); if !model.letters.isEmpty { Text(MobileL10n.format("%@ 封", [String(model.letters.count)])).font(.subheadline).foregroundStyle(.secondary) } } }
                .accessibilityIdentifier("letters-entry")
            if records.isEmpty && drafts.isEmpty { EmptyMessage(title: "还没有记录", detail: "点中间按钮说一段，或点右上角写一段。") }
            ForEach(months, id: \.self) { month in Section(LocalizedStringKey(month)) {
                ForEach(records.filter { self.month($0) == month }) { record in
                    NavigationLink { RecordView(record: record) } label: { RecordRow(record: record) }
                        .listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .accessibilityIdentifier("record-" + record.filename)
                        .swipeActions { Button("删除", role: .destructive) { deleting = record } }
                        .contextMenu { Button("删除", role: .destructive) { deleting = record } }
                }
            } }
            if !drafts.isEmpty { Section("草稿") { ForEach(drafts) { draft in NavigationLink { CaptureHistoryDetail(draft: draft) } label: { VStack(alignment: .leading, spacing: 6) { Label(String(draft.text.prefix(80)), systemImage: draft.kind == "voice" ? "mic" : "doc.text"); Text("草稿").font(.caption).foregroundStyle(.secondary) } } } } }
        }.listStyle(.plain).background(Theme.canvas).navigationTitle(MobileL10n.text("生活记录")).refreshable { await model.refresh() }
        .toolbar { ToolbarItemGroup(placement: .topBarTrailing) { Button("新建记录", systemImage: "square.and.pencil") { model.presented = .writing }.accessibilityLabel("新建记录") } }
        .confirmationDialog("移到最近删除？保留 30 天。", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) { Button("移到最近删除", role: .destructive) { guard let deleting else { return }; model.perform { try await model.delete(deleting) } } }
        
    }
}

struct FolderBrowserView: View {
    @EnvironmentObject private var model: AppModel
    @State private var current = ""
    @State private var name = ""
    @State private var create = false
    @State private var alphabetical = true
    private var folders: [String] {
        let prefix = current.isEmpty ? "" : current + "/"
        return Array(Set(model.sourceFolders.compactMap { path in guard path.hasPrefix(prefix) else { return nil }; return path.dropFirst(prefix.count).split(separator: "/").first.map(String.init) })).sorted()
    }
    private var records: [RecordSummary] {
        guard let base = model.active?.base else { return [] }
        return model.records.filter { $0.folder(in: base) == current }.sorted { alphabetical ? $0.title.localizedStandardCompare($1.title) == .orderedAscending : $0.modifiedAt > $1.modifiedAt }
    }
    private func full(_ child: String) -> String { current.isEmpty ? child : current + "/" + child }
    /// Records in a folder and everything beneath it.
    private func count(in folder: String) -> Int { guard let base = model.active?.base else { return 0 }; return model.records.filter { let own = $0.folder(in: base); return own == folder || own.hasPrefix(folder + "/") }.count }
    var body: some View {
        List {
            ScrollView(.horizontal, showsIndicators: false) { HStack { Button("生活记录") { current = "" }; ForEach(Array(current.split(separator: "/").enumerated()), id: \.offset) { index, part in Image(systemName: "chevron.right").font(.caption); Button(String(part)) { current = current.split(separator: "/").prefix(index + 1).joined(separator: "/") }.fontWeight(index == current.split(separator: "/").count - 1 ? .semibold : .regular) } } }
            ForEach(folders, id: \.self) { child in
                let folder = full(child)
                Button { current = folder } label: { HStack { Label(child, systemImage: "folder"); Spacer(); Text(String(count(in: folder))).foregroundStyle(.secondary); Image(systemName: "chevron.right") } }
            }
            ForEach(records) { record in NavigationLink { RecordView(record: record) } label: { RecordRow(record: record) }.accessibilityIdentifier("record-" + record.filename) }
            if folders.isEmpty && records.isEmpty { EmptyMessage(title: "这里还没有内容", detail: "点右上角新建文件夹，或回到此刻记一段。", symbol: "folder") }
        }.navigationTitle(current.isEmpty ? MobileL10n.text("文件夹") : URL(fileURLWithPath: current).lastPathComponent).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Menu { Button("新建文件夹") { name = ""; create = true }; Button("新记录") { model.perform { if !current.isEmpty { model.folder = current }; model.presented = .writing } } } label: { Label("新建", systemImage: "plus") }
            Menu { Toggle("按名称排序", isOn: $alphabetical); if !current.isEmpty { Button("返回上一层") { current = current.split(separator: "/").dropLast().joined(separator: "/") } } } label: { Label("排序与显示", systemImage: "ellipsis") }
        }
        .alert("新建文件夹", isPresented: $create) { TextField("名称", text: $name); Button("创建") { model.perform { try await model.store?.createFolder(full(name)); await model.refresh() } }; Button("取消", role: .cancel) {} }
        
    }
}

struct RecordView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    var record: RecordSummary
    @State private var content: Record?
    @State private var failure: String?
    @State private var fontSize: Double = 17
    @State private var editor = false
    @State private var deleting = false
    /// The list's latest view of this record, so an edit made here or on the Mac reloads the text.
    private var latest: RecordSummary { model.records.first { $0.path == record.path } ?? record }
    private var paragraphs: [String] { content?.bodyMarkdown.components(separatedBy: "\n\n").filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } ?? [] }
    private var origin: String { record.isConflictCopy ? MobileL10n.text("冲突副本") : record.fromPhone ? MobileL10n.text("来自 iPhone") : MobileL10n.text("来自 Mac") }
    var body: some View {
        Group {
            if let content {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        Text(latest.title).font(.custom("Songti SC", size: 24, relativeTo: .title2)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                        Text(record.modifiedAt, style: .date).font(.caption).foregroundStyle(.secondary)
                        Label(origin, systemImage: record.isConflictCopy ? "exclamationmark.triangle" : record.fromPhone ? "iphone" : "macbook").font(.caption).foregroundStyle(record.isConflictCopy ? .red : Theme.blue)
                        ForEach(Array(paragraphs.enumerated()), id: \.offset) { _, paragraph in
                            Text((try? AttributedString(markdown: paragraph, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(paragraph)).font(Theme.serif(fontSize)).lineSpacing(fontSize * 0.8).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                        }
                    }.padding(20)
                }
            } else if let failure {
                EmptyMessage(title: "打不开这份记录", detail: failure, symbol: "icloud.slash")
                Button("重试") { Task { await load() } }.buttonStyle(.bordered)
            } else {
                ProgressView(record.downloaded ? "正在读取…" : "正在从 iCloud 下载…")
                Text(record.downloaded ? "" : "第一次打开需要下载，之后可以离线阅读。").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.bottom, 8).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).background(Theme.canvas)
        .navigationTitle(MobileL10n.text("阅读")).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if content != nil, !record.isConflictCopy { Button("编辑") { editor = true }.accessibilityIdentifier("record-edit") }
            Menu {
                Text(record.path)
                ShareLink(item: content?.markdown ?? "") { Label("导出 Markdown", systemImage: "square.and.arrow.up") }
                Button("复制全文") { UIPasteboard.general.string = content?.markdown }
                Button("删除", role: .destructive) { deleting = true }
            } label: { Label("更多", systemImage: "ellipsis") }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { if content != nil { BottomActionBar { ReadingBar(fontSize: $fontSize, spoken: content?.spokenText ?? "") } } }
        .sheet(isPresented: $editor, onDismiss: { Task { await model.refresh() } }) { if let content { NavigationStack { RecordEditorView(record: record, opened: content) }.environmentObject(model).modifier(ShellErrorAlert()) } }
        .confirmationDialog("移到最近删除？保留 30 天。", isPresented: $deleting) { Button("移到最近删除", role: .destructive) { model.perform { try await model.delete(record); dismiss() } } }
        .task(id: latest.modifiedAt) { await load() }
        
    }
    private func load() async {
        do { content = try await model.record(latest); failure = nil }
        catch is CancellationError {} catch { failure = error.localizedDescription }
    }
}

@MainActor final class ReadAloudSpeaker: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published private(set) var speaking = false
    private let synthesizer = AVSpeechSynthesizer()
    override init() { super.init(); synthesizer.delegate = self }
    func toggle(_ text: String) {
        if speaking { stop(); return }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let speech = AVSpeechUtterance(string: text)
        speech.voice = AVSpeechSynthesisVoice(language: NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? AVSpeechSynthesisVoice.currentLanguageCode())
        speaking = true; synthesizer.speak(speech)
    }
    func stop() { if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }; speaking = false }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) { Task { @MainActor in self.speaking = false } }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) { Task { @MainActor in self.speaking = false } }
}

/// Type size and read-aloud, the same for everything read here: records and letters.
struct ReadingBar: View {
    @Binding var fontSize: Double
    var spoken: String
    @StateObject private var speaker = ReadAloudSpeaker()
    var body: some View { ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { typeSizeButtons; Spacer(minLength: 8); speakButton.fixedSize() }
        VStack(spacing: 8) { HStack(spacing: 8) { typeSizeButtons }; speakButton.frame(maxWidth: .infinity) }
    }.onDisappear { speaker.stop() } }
    private var typeSizeButtons: some View {
        HStack(spacing: 8) {
            Button { fontSize = max(15, fontSize - 1) } label: { Label("缩小字号", systemImage: "textformat.size.smaller").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44) }
            Button { fontSize = min(28, fontSize + 1) } label: { Label("放大字号", systemImage: "textformat.size.larger").labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44) }
        }
    }
    private var speakButton: some View {
        Button(speaker.speaking ? MobileL10n.text("停止朗读") : MobileL10n.text("朗读"), systemImage: "speaker.wave.2") { speaker.toggle(spoken) }.frame(minHeight: 44)
    }
}

struct RecordEditorView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.scenePhase) private var scenePhase
    var record: RecordSummary
    var opened: Record
    @State private var markdown = ""
    @State private var hash = ""
    @State private var saved = ""
    @State private var status = ""
    @State private var conflict: String?
    @State private var remoteMarkdown = ""
    @State private var remoteHash = ""
    private struct EditSnapshot { var markdown: String }
    @State private var undoStack: [EditSnapshot] = []
    @State private var lastEditField: String?
    @State private var lastEditAt = Date.distantPast
    @State private var cancelling = false
    @State private var saving = false
    private var content: String { opened.markdown(withBody: markdown) }
    var body: some View { VStack(alignment: .leading, spacing: verticalSizeClass == .compact ? 4 : 8) {
        Text(record.title).font(.custom("Songti SC", size: verticalSizeClass == .compact ? 17 : 22, relativeTo: .title3)).fixedSize(horizontal: false, vertical: true).padding(.horizontal).accessibilityAddTraits(.isHeader)
        if verticalSizeClass != .compact { Text(model.online ? MobileL10n.text(status) : MobileL10n.text("离线 · 修改会在这台 iPhone 等待上传")).font(.caption).foregroundStyle(.secondary).padding(.horizontal) }
        TextEditor(text: markdownBinding).accessibilityIdentifier("record-editor-body").font(Theme.serif(17)).lineSpacing(10).padding(.horizontal).frame(minHeight: 44).layoutPriority(1)
    }.navigationTitle("编辑记录").navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { if content == opened.markdown { dismiss() } else { cancelling = true } }.accessibilityIdentifier("record-editor-cancel") }
        ToolbarItem(placement: .confirmationAction) { Button("完成") { model.perform { if try await save() { await model.refresh(); dismiss() } } }.accessibilityIdentifier("record-editor-save") }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar(verticalPadding: verticalSizeClass == .compact ? 4 : 12) {
        ScrollView(.horizontal) { HStack(spacing: 12) {
            Button { append("**文字**") } label: { Label("粗体", systemImage: "bold").frame(minWidth: 44, minHeight: 44) }
            Button { append("\n- ") } label: { Label("列表", systemImage: "list.bullet").frame(minWidth: 44, minHeight: 44) }
            Button { append("\n> ") } label: { Label("引用", systemImage: "text.quote").frame(minWidth: 44, minHeight: 44) }
            Button { if let previous = undoStack.popLast() { markdown = previous.markdown; lastEditField = nil } } label: { Label("撤销", systemImage: "arrow.uturn.backward").frame(minWidth: 44, minHeight: 44) }.disabled(undoStack.isEmpty).accessibilityIdentifier("record-editor-undo")
        }.labelStyle(.iconOnly).buttonStyle(.plain).controlSize(.regular).frame(minHeight: 44) }
    } }
    .onAppear { markdown = opened.editableBody; hash = opened.hash; saved = opened.markdown }
    .task(id: content) { do { try await Task.sleep(for: .seconds(2)); try Task.checkCancellation(); if !hash.isEmpty && content != saved && conflict == nil { _ = try await save() } } catch is CancellationError {} catch { model.error = error.localizedDescription } }
    .onChange(of: scenePhase) { _, phase in if phase != .active && content != opened.markdown && conflict == nil { model.perform { _ = try await save() } } }
    .interactiveDismissDisabled(content != opened.markdown || saving)
    .confirmationDialog("退出编辑？", isPresented: $cancelling) {
        Button("保留修改并关闭") { model.perform { if try await save() { await model.refresh(); dismiss() } } }
        Button("放弃本次全部修改", role: .destructive) { markdown = opened.editableBody; model.perform { if try await save() { await model.refresh(); dismiss() } } }
        Button("继续编辑", role: .cancel) {}
    } message: { Text("部分修改可能已经自动保存。放弃会按内容哈希恢复打开编辑时的版本；其他设备有新修改时仍会保留冲突副本。") }
    .sheet(isPresented: Binding(get: { conflict != nil }, set: { if !$0 { conflict = nil } })) { NavigationStack { ConflictMergeView(local: content, remote: remoteMarkdown, keepBoth: { resolve(content, keepCopy: true) }, keepLocal: { resolve(content, keepCopy: false) }, keepRemote: { resolve(remoteMarkdown, keepCopy: false) }) { merged in resolve(merged, keepCopy: false) }.toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { conflict = nil } } } }.environmentObject(model).modifier(ShellErrorAlert()) }.accessibilityElement(children: .contain) }
    private var markdownBinding: Binding<String> { Binding(get: { markdown }, set: { value in guard value != markdown else { return }; rememberEdit(field: "body"); markdown = value }) }
    private func rememberEdit(field: String) {
        let now = Date(); defer { lastEditField = field; lastEditAt = now }
        guard field == "tool" || lastEditField != field || now.timeIntervalSince(lastEditAt) >= 0.8 else { return }
        undoStack.append(EditSnapshot(markdown: markdown)); if undoStack.count > 200 { undoStack.removeFirst(undoStack.count - 200) }
    }
    private func append(_ value: String) { rememberEdit(field: "tool"); markdown += value }
    private func save() async throws -> Bool {
        guard let store = model.store, conflict == nil, !saving else { return false }
        saving = true; defer { saving = false }
        let value = content
        do {
            try await store.saveEdit(path: record.path, expectedHash: hash, markdown: value)
            hash = MobileProtocol.hash(Data(value.utf8)); saved = value; status = "已保存"
            return true
        } catch MobileError.conflict(let url) {
            // The Mac changed this record after it was opened. Both versions now exist; let the reader choose.
            let remote = try await store.read(record.path)
            remoteMarkdown = String(data: remote, encoding: .utf8) ?? ""; remoteHash = MobileProtocol.hash(remote)
            conflict = String(url.path.dropFirst(store.root.path.count + 1)); status = "两个版本均已保留，等待你确认"
            return false
        }
    }
    private func resolve(_ value: String, keepCopy: Bool) {
        guard let conflict, let expected = Optional(remoteHash) else { return }
        model.perform {
            try await model.store?.resolveConflict(path: record.path, expectedHash: expected, markdown: value, conflictPath: conflict, keepCopy: keepCopy)
            self.conflict = nil; await model.refresh(); dismiss()
        }
    }
}

struct ConflictMergeView: View {
    var local: String; var remote: String; var keepBoth: () -> Void
    var keepLocal: () -> Void = {}; var keepRemote: () -> Void = {}; var save: (String) -> Void
    @State private var picks: [Int: Bool] = [:]
    @State private var merged = ""
    @State private var advanced = false
    @State private var editing = false
    private var localParts: [String] { local.components(separatedBy: "\n\n") }
    private var remoteParts: [String] { remote.components(separatedBy: "\n\n") }
    var body: some View { Screen {
        Text("这份记录在不同设备上都被修改过。").font(.headline)
        Text("建议两份都保留。逐段合并按段落序号对照；增删可能错位，请核对全文。").font(.subheadline)
        if !advanced { Paper { Text("iPhone 版本").font(.headline); Text(local).font(Theme.serif(17)).textSelection(.enabled) }; Paper { Text("另一台设备的版本").font(.headline); Text(remote).font(Theme.serif(17)).textSelection(.enabled) }; Button("两份都保留（建议）", action: keepBoth).buttonStyle(PrimaryButton()); Button("保留 iPhone 版", action: keepLocal); Button("保留另一版本", action: keepRemote); Button("逐段合并") { advanced = true } }
        else if editing { TextEditor(text: $merged).accessibilityLabel("核对后的合并内容").frame(minHeight: 400).font(Theme.serif(17)); Button("保存核对后的合并内容") { save(merged) }.disabled(merged.isEmpty) }
        else {
            ForEach(0..<max(localParts.count, remoteParts.count), id: \.self) { index in
                let own = index < localParts.count ? localParts[index] : ""
                let other = index < remoteParts.count ? remoteParts[index] : ""
                Paper { Text(MobileL10n.format("段落 %@", [String(describing: index + 1)])).font(.caption); if own == other { Text(own).font(Theme.serif(17)) } else {
                    Button { picks[index] = true } label: { VStack(alignment: .leading) { Label("这台 iPhone", systemImage: (picks[index] ?? true) ? "checkmark.circle.fill" : "circle"); Text(own.isEmpty ? MobileL10n.text("（此版本没有这一段）") : own).font(Theme.serif(17)).foregroundStyle(.primary) } }
                    Divider()
                    Button { picks[index] = false } label: { VStack(alignment: .leading) { Label("另一台设备", systemImage: !(picks[index] ?? true) ? "checkmark.circle.fill" : "circle"); Text(other.isEmpty ? MobileL10n.text("（此版本没有这一段）") : other).font(Theme.serif(17)).foregroundStyle(.primary) } }
                } }
            }
            Button("核对合并全文") { merged = (0..<max(localParts.count, remoteParts.count)).map { index in (picks[index] ?? true) ? (index < localParts.count ? localParts[index] : "") : (index < remoteParts.count ? remoteParts[index] : "") }.filter { !$0.isEmpty }.joined(separator: "\n\n"); editing = true }
        }
        if advanced { Button("返回上一步") { advanced = false; editing = false } }
    }.navigationTitle("同步冲突").navigationBarTitleDisplayMode(.inline).interactiveDismissDisabled() }
}

/// Full-text search over what is already on this phone. Nothing is sent anywhere.
struct SearchView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var matches: [RecordSummary] = []
    @State private var texts: [String: Record] = [:]
    @State private var searching = false
    @State private var recent: [String] = []
    @State private var loaded = false
    @FocusState private var focused: Bool
    private var historyKey: String { "search.recent." + (model.active?.base.id ?? "none") }
    private func highlight(_ text: String) -> AttributedString {
        var value = AttributedString(text)
        guard !query.isEmpty else { return value }
        var range = value.startIndex..<value.endIndex
        while let found = value[range].range(of: query, options: [.caseInsensitive]) {
            value[found].backgroundColor = Theme.pale; value[found].foregroundColor = Theme.blue
            guard found.upperBound < value.endIndex else { break }
            range = found.upperBound..<value.endIndex
        }
        return value
    }
    private func snippet(_ text: Record) -> String {
        let body = text.bodyMarkdown
        guard let range = body.range(of: query, options: .caseInsensitive) else { return text.excerpt }
        let start = body.index(range.lowerBound, offsetBy: -40, limitedBy: body.startIndex) ?? body.startIndex
        return String(body[start...].prefix(180)).replacingOccurrences(of: "\n", with: " ")
    }
    private func remember() {
        let value = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return }
        recent = Array(([value] + recent.filter { $0 != value }).prefix(10)); UserDefaults.standard.set(recent, forKey: historyKey)
    }
    var body: some View { List {
        if !model.online { Text("离线 · 只搜索这台 iPhone 上已有的记录").font(.footnote).foregroundStyle(Theme.orange) }
        if query.isEmpty {
            if !recent.isEmpty { Section("最近搜索") { ForEach(recent, id: \.self) { value in Button(value) { query = value } }; Button("清除搜索历史", role: .destructive) { recent = []; UserDefaults.standard.removeObject(forKey: historyKey) } } }
            Section("快捷动作") { Button("说一段", systemImage: "mic") { dismiss(); model.presented = .recording } }
            Text("搜索这台 iPhone 上已有的记录全文。还没从 iCloud 下载的记录不参与搜索，打开一次后即可被搜到。").font(.footnote).foregroundStyle(.secondary)
        } else if searching { HStack { ProgressView(); Text("正在搜索…") } }
        else {
            ForEach(matches) { record in
                NavigationLink { RecordView(record: record) } label: { SearchResultRow(record: record, title: highlight(record.title), snippet: highlight(snippet(texts[record.path] ?? Record(path: record.path, markdown: "")))) }
                    .accessibilityIdentifier("search-result-" + record.filename)
            }
            if matches.isEmpty { EmptyMessage(title: MobileL10n.format("没有找到与“%@”相关的内容", [query]), detail: "换个说法、试试更短的词，或检查拼写。尚未下载的记录不会出现在结果里。", symbol: "magnifyingglass") }
        }
    }.scrollDismissesKeyboard(.interactively).safeAreaInset(edge: .top) { HStack { Image(systemName: "magnifyingglass").foregroundStyle(.secondary); TextField("搜索记录", text: $query).accessibilityIdentifier("record-search-input").focused($focused).submitLabel(.search).onSubmit { remember(); focused = false }; if !query.isEmpty { Button("清除", systemImage: "xmark.circle.fill") { query = "" }.labelStyle(.iconOnly).foregroundStyle(.secondary).frame(minWidth: 44, minHeight: 44) } }.padding(.horizontal, 16).padding(.vertical, 8).background(.bar) }.navigationTitle("搜索").navigationBarTitleDisplayMode(.inline)
    .toolbar { Button("取消") { dismiss() } }
    .task { guard !loaded else { return }; loaded = true; recent = UserDefaults.standard.stringArray(forKey: historyKey) ?? []; focused = true }
    .onDisappear { focused = false }
    .task(id: query) {
        let value = query.trimmingCharacters(in: .whitespacesAndNewlines)
        searching = !value.isEmpty
        do {
            try await Task.sleep(for: .milliseconds(300)); try Task.checkCancellation()
            guard !value.isEmpty else { matches = []; texts = [:]; searching = false; return }
            let documents = try await model.searchableRecords()
            try Task.checkCancellation()
            var found: [String: Record] = [:]
            for document in documents where document.title.localizedCaseInsensitiveContains(value) || document.bodyMarkdown.localizedCaseInsensitiveContains(value) { found[document.path] = document }
            texts = found
            matches = model.records.filter { found[$0.path] != nil }
            remember()
            searching = false
        } catch is CancellationError {} catch { searching = false; model.error = error.localizedDescription }
    }
    .accessibilityElement(children: .contain).accessibilityIdentifier(query.isEmpty ? "SRC-1" : "SRC-2") }
}
struct SearchResultRow: View {
    var record: RecordSummary
    var title: AttributedString
    var snippet: AttributedString
    var body: some View { HStack(alignment: .top) {
        Image(systemName: record.fromPhone ? "iphone" : "doc.text").foregroundStyle(Theme.blue)
        VStack(alignment: .leading, spacing: 6) { Text(title); Text(snippet).font(.caption).lineLimit(3).foregroundStyle(.secondary); Text(record.modifiedAt, style: .date).font(.caption2).foregroundStyle(.secondary) }
    } }
}
