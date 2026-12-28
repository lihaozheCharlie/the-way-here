import SwiftUI
import TWHCore
import UIKit
import AVFoundation

struct NowView: View {
    @EnvironmentObject private var model: AppModel
    @State private var result = ""
    @State private var deletingDraft: Draft?
    @FocusState private var editing: Bool
    @ScaledMetric(relativeTo: .body) private var inputHeight: CGFloat = 104
    @Environment(\.dynamicTypeSize) private var typeSize
    private var emptyDraft: Bool { model.draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var draftStored: Bool { model.drafts.contains { $0.id == model.draftId && $0.text == model.draftText && $0.status != "discarded" } }
    /// Drafts kept during the day, except the one already loaded in the editor above.
    private var pendingDrafts: [Draft] {
        model.drafts.filter { draft in
            model.isCapture(draft) && model.captureStatus(draft) == "draft"
                && !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && !(draft.id == model.draftId && !model.draftText.isEmpty)
        }
    }
    private var saveAllCount: Int {
        let stored = model.drafts.filter { model.isCapture($0) && model.captureStatus($0) == "draft" && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return stored.count + ((!emptyDraft && !stored.contains { $0.id == model.draftId }) ? 1 : 0)
    }
    var body: some View {
        GeometryReader { geometry in
            let compact = geometry.size.height < 620 || typeSize >= .xxxLarge || !model.draftText.isEmpty
            ScrollViewReader { scroll in Screen {
                ShellSyncSummary()
                if !result.isEmpty { Paper { HStack { Label(MobileL10n.text(result), systemImage: "checkmark.circle"); Spacer(); Button("收起", systemImage: "xmark") { result = "" }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44) }; Button("查看记录") { model.selectedTab = 1 } }.id("capture-result") }
                if !editing && result.isEmpty {
                    if compact { Label(model.draftText.isEmpty ? MobileL10n.text("第 1 天 · 从此刻开始") : MobileL10n.text(draftStored ? "草稿已保留" : "草稿未保存"), systemImage: "heart").font(.caption).foregroundStyle(Theme.blue) }
                    else { VStack(alignment: .leading, spacing: 6) {
                        Text("此刻有什么，\n都可以说说").font(Theme.serif(25)).fixedSize(horizontal: false, vertical: true)
                        Text(MobileL10n.text(model.active?.library.location == .device ? "说下来或写下来。这个知识库现在只在这台 iPhone 上，迁到 iCloud 后才会送到 Mac。" : "说下来或写下来。原文经 iCloud 送到 Mac，整理和构建都在那里完成。")).font(.subheadline).foregroundStyle(.secondary)
                    }.padding(.horizontal, 2) }
                }
                Paper {
                    TextEditor(text: $model.draftText).focused($editing).frame(height: inputHeight).font(.body).accessibilityLabel("此刻发生了什么").overlay(alignment: .topLeading) { if model.draftText.isEmpty { Text("此刻发生了什么？写下来，或说一段……").foregroundStyle(.secondary).padding(.top, 8).padding(.leading, 4).allowsHitTesting(false).accessibilityHidden(true) } }
                    if model.records.isEmpty && emptyDraft { ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { ForEach(["今天最让我在意的是…", "刚才发生了一件小事…", "我想记住这个瞬间…"], id: \.self) { opening in Button { model.draftText = MobileL10n.text(opening); editing = true } label: { Text(LocalizedStringKey(opening)).font(.footnote).lineLimit(1).padding(.horizontal, 12).padding(.vertical, 8).background(Theme.pale, in: Capsule()).foregroundStyle(Theme.blue).frame(minHeight: 44) }.buttonStyle(.plain) } } }.frame(height: 44) }
                    HStack { Button("说一段", systemImage: "mic") { model.presented = .recording }.buttonStyle(.bordered); Spacer(); Button("暂存") { editing = false; model.perform { try await model.saveDraft(); model.draftText = ""; model.draftId = UUID().uuidString.lowercased(); model.message = "草稿已保留" } }.frame(minHeight: 44).disabled(emptyDraft); Button("展开", systemImage: "arrow.up.left.and.arrow.down.right") { model.presented = .writing }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44) }
                }
                Text("只保存原文，不调用模型。").font(.caption).foregroundStyle(.secondary)
                if !pendingDrafts.isEmpty {
                    HStack {
                        Text("待保存").font(.headline)
                        Spacer()
                        Button(MobileL10n.format("全部保存（%@）", [String(saveAllCount)])) {
                            editing = false
                            model.perform {
                                let count = try await model.saveAllDrafts()
                                if count > 0 { result = MobileL10n.format("已保存 %@ 条记录", [String(count)]) }
                            }
                        }.buttonStyle(.bordered).frame(minHeight: 44).disabled(model.savingOriginal).accessibilityIdentifier("save-all-drafts")
                    }
                    ForEach(pendingDrafts) { draft in
                        Button { model.perform { try await model.restoreCapture(draft, edit: false); editing = true } } label: {
                            Paper {
                                Text(String(draft.text.prefix(120))).font(Theme.serif(16)).foregroundStyle(Theme.ink).multilineTextAlignment(.leading).lineLimit(3)
                                HStack { Label(MobileProtocol.displayTime(draft.updatedAt), systemImage: "clock"); Spacer(); Label(draft.folder, systemImage: "folder") }.font(.caption).foregroundStyle(.secondary)
                            }
                        }.buttonStyle(.plain).contextMenu { Button("删除", role: .destructive) { deletingDraft = draft } }
                            .accessibilityIdentifier("draft-" + draft.id)
                    }
                }
                if !model.drafts.isEmpty { Button { model.presented = .history } label: { Label(MobileL10n.format("草稿 %@ · 已保存 %@", [String(model.drafts.filter { model.captureStatus($0) == "draft" }.count), String(model.drafts.filter { model.captureStatus($0) == "saved" }.count)]), systemImage: "clock.arrow.circlepath").frame(minHeight: 44) } }
                if !model.records.isEmpty {
                    Text("最近记录").font(.headline)
                    ForEach(Array(model.records.prefix(3))) { record in NavigationLink { RecordView(record: record) } label: { Paper { RecordRow(record: record, showDisclosure: true) } }.buttonStyle(.plain) }
                }
            }.accessibilityElement(children: .contain)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                BottomActionBar {
                    HStack(spacing: 12) {
                        Button { model.presented = .folder } label: { Label(model.folder, systemImage: "folder").font(.subheadline.weight(.medium)).lineLimit(1) }.buttonStyle(.bordered).controlSize(.large).frame(minHeight: 44).accessibilityLabel(MobileL10n.format("保存到 生活记录 / %@", [model.folder]))
                        Button("保存") { model.perform { try await model.saveOriginal(); result = "已保存原文" } }.buttonStyle(PrimaryButton()).disabled(emptyDraft || model.savingOriginal).accessibilityIdentifier("capture-save-original")
                    }
                }
            }
            .confirmationDialog("删除这条草稿？只删除这台 iPhone 上的草稿。", isPresented: Binding(get: { deletingDraft != nil }, set: { if !$0 { deletingDraft = nil } })) { Button("删除", role: .destructive) { guard let deletingDraft else { return }; model.perform { try await model.discardCapture(deletingDraft) }; self.deletingDraft = nil } }
            .onChange(of: result) { _, value in
                guard !value.isEmpty else { return }; editing = false
                withAnimation { scroll.scrollTo("capture-result", anchor: .top) }
            } }
            .navigationTitle("此刻").refreshable { await model.refresh() }
        }
    }
}

struct WritingView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var saved = ""
    @State private var pickingFolder = false
    var body: some View {
        VStack(spacing: 8) {
            HStack { Text(MobileL10n.format("%@ 字", [String(describing: model.draftText.count)])); Spacer(); Text(LocalizedStringKey(saved)) }.font(.caption).foregroundStyle(.secondary).padding(.horizontal)
            CaptureNativeEditor(text: $model.draftText, label: MobileL10n.text("记录正文"), initialFocus: true).padding(.horizontal)
        }.safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar {
            HStack {
                Button("语音", systemImage: "mic") { model.presented = .recording }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                Button("保存位置", systemImage: "folder") { pickingFolder = true }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                Spacer()
                Button("保存") { model.perform { try await model.saveOriginal(); dismiss() } }.buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(model.draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.savingOriginal).accessibilityIdentifier("writing-save")
            }
        } }
        .navigationTitle("写一段").navigationBarTitleDisplayMode(.inline).toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { model.perform { try await model.saveDraft(); dismiss() } } } }
        // The folder list opens above the editor, so choosing one leaves the writer where they were.
        .sheet(isPresented: $pickingFolder) { NavigationStack { FolderPickerView { model.folder = $0 } }.modifier(ShellErrorAlert()) }
        .task(id: model.draftText) { do { try await Task.sleep(for: .milliseconds(700)); try Task.checkCancellation(); saved = "自动保存中…"; try await model.saveDraft(); saved = "草稿已保存" } catch is CancellationError {} catch { saved = "草稿保存失败，文字仍在本机"; model.error = error.localizedDescription } }
        .onDisappear { model.perform { try await model.saveDraft() } }
        // A container of its own, so the bar below keeps identifiers such as `writing-save`.
        .accessibilityElement(children: .contain)
    }
}

struct RecordingView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var recorder = SpeechRecorder()
    @State private var cancel = false
    @State private var pausedBeforeCancel = false
    @State private var initialText = ""
    @State private var originalDraftId = ""
    @State private var knowledgeBaseId = ""
    @State private var finished = false
    var body: some View {
        VStack(spacing: 12) {
            Text(String(format: "%02d:%02d", recorder.seconds / 60, recorder.seconds % 60)).font(.title2.monospacedDigit())
            CaptureNativeEditor(text: Binding(get: { recorder.transcript }, set: { recorder.editTranscript($0) }), label: MobileL10n.text("实时识别文字，可修改"), uncertainWords: recorder.uncertainWords).padding()
            if !recorder.uncertainWords.isEmpty { Text(MobileL10n.text("请核对：") + recorder.uncertainWords.joined(separator: MobileL10n.language == "zh-Hans" ? "、" : ", ")).underline(true, pattern: .dot).font(.caption).foregroundStyle(.secondary) }
            Text("本机识别 · 文字可修订，修订时自动暂停").font(.caption).foregroundStyle(.secondary)
            if recorder.error == nil {
                HStack(spacing: 4) { ForEach(0..<24) { index in Capsule().fill(Theme.blue).frame(width: 4, height: CGFloat(8 + recorder.level * Float(20 + index % 7 * 6))) } }.frame(height: 44).accessibilityLabel(recorder.paused ? MobileL10n.text("已暂停录音") : MobileL10n.text("正在本机录音"))
            }
            if let error = recorder.error {
                Text(MobileL10n.text(error)).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                HStack(spacing: 12) {
                    Button("重试") { recorder.stop(); Task { await recorder.start() } }.buttonStyle(.bordered)
                    Button("打开系统设置") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }.buttonStyle(.bordered)
                }
            }
        }.safeAreaInset(edge: .bottom, spacing: 0) { BottomActionBar {
            HStack(spacing: 12) {
                Button("改用键盘", systemImage: "keyboard") { finish(next: .writing) }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                Spacer(minLength: 0)
                Button(recorder.paused ? MobileL10n.text("继续") : MobileL10n.text("暂停"), systemImage: recorder.paused ? "play" : "pause") { recorder.paused ? recorder.resume() : recorder.pause() }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).disabled(!recorder.running)
                Button("完成") { finish(next: .writing) }.buttonStyle(.borderedProminent).frame(minHeight: 44)
            }
        } }.navigationTitle("说一段").navigationBarTitleDisplayMode(.inline).toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") {
            if recorder.transcript.contains(where: { !$0.isWhitespace }) { pausedBeforeCancel = recorder.paused; recorder.pause(); cancel = true }
            else { discardRecording() }
        } } }
            .confirmationDialog("要结束这次录音吗？", isPresented: $cancel) { Button("保留文字并离开") { finish() }; Button("丢弃这次录音", role: .destructive) { discardRecording() }; Button("继续录音", role: .cancel) { if !pausedBeforeCancel { recorder.resume() } } }
            .task { initialText = model.draftText; originalDraftId = model.draftId; knowledgeBaseId = model.active?.base.id ?? ""; recorder.onExternalFinish = { finish(next: .writing) }; recorder.onExternalPause = { preserve() }; await recorder.start() }
            .onChange(of: scenePhase) { _, value in if value != .active { recorder.pause(); preserve() } }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in recorder.pause(); preserve() }
            .onDisappear { recorder.stop(); if !finished { preserve() } }
    }
    private func finish(next: AppModel.Modal? = nil) {
        guard !finished else { return }; finished = true
        let heard = recorder.transcript.contains(where: { !$0.isWhitespace })
        recorder.stop(); preserve(); dismiss()
        if let next { Task { try? await Task.sleep(for: .milliseconds(350)); model.presented = next } }
        if heard, UserDefaults.standard.object(forKey: "speech.undo") as? Bool ?? true { model.recordingUndo = .init(knowledgeBaseId: knowledgeBaseId, draftId: originalDraftId, text: initialText, expires: Date().addingTimeInterval(3)) }
    }
    /// Keeps what was recognised as a draft, the way the keyboard editor does. Nothing heard
    /// and nothing typed beforehand leaves nothing to keep.
    private func preserve() {
        guard model.active?.base.id == knowledgeBaseId else { return }
        let heard = recorder.transcript.contains(where: { !$0.isWhitespace })
        model.draftText = [initialText, recorder.transcript].filter { !$0.isEmpty }.joined(separator: "\n")
        model.draftId = originalDraftId
        model.perform { try await model.saveDraft(kind: heard ? "voice" : nil) }
    }
    private func discardRecording() {
        finished = true; recorder.stop()
        if model.active?.base.id == knowledgeBaseId {
            model.draftText = initialText; model.draftId = originalDraftId
            model.perform { try await model.saveDraft() }
        }
        dismiss()
    }
}

struct HistoryView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var filter = "全部"
    @State private var query = ""
    @State private var deleting: Draft?
    private var deleteTitle: LocalizedStringKey {
        guard let deleting else { return "删除这条记录？原始文件会在最近删除保留 30 天。" }
        return model.captureStatus(deleting) == "saved" ? "删除这条记录？原始文件会在最近删除保留 30 天。" : "删除这条草稿？只删除这台 iPhone 上的草稿。"
    }
    private var entries: [Draft] {
        model.drafts.filter { draft in
            let status = model.captureStatus(draft)
            guard model.isCapture(draft), status != "discarded", query.isEmpty || draft.text.localizedCaseInsensitiveContains(query) else { return false }
            switch filter { case "草稿": return status == "draft"; case "已保存": return status == "saved"; default: return true }
        }
    }
    var body: some View {
        List {
            Picker("历史分类", selection: $filter) { ForEach(["全部", "草稿", "已保存"], id: \.self) { Text(LocalizedStringKey($0)) } }.pickerStyle(.segmented)
            ForEach(entries) { draft in
                NavigationLink { CaptureHistoryDetail(draft: draft) } label: {
                    VStack(alignment: .leading, spacing: 6) { Text(String(draft.text.prefix(80))).lineLimit(2); HStack { Label(MobileProtocol.displayTime(draft.updatedAt), systemImage: draft.kind == "voice" ? "mic" : "text.alignleft"); Spacer(); Text(model.captureStatus(draft) == "saved" ? MobileL10n.text("已保存") : MobileL10n.text("草稿")) }.font(.caption).foregroundStyle(.secondary) }
                }.swipeActions { Button("删除", role: .destructive) { deleting = draft } }
            }
            if entries.isEmpty { EmptyMessage(title: "还没有记录", detail: "说一句话就可以开始。") }
        }.navigationTitle("历史记录").navigationBarTitleDisplayMode(.inline).searchable(text: $query, prompt: "搜索历史记录").refreshable { await model.refresh() }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
            .confirmationDialog(deleteTitle, isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) { Button("删除", role: .destructive) { guard let deleting else { return }; model.perform { try await model.discardCapture(deleting) }; self.deleting = nil } }
            
    }
}

struct FolderPickerView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var newFolder = ""
    @State private var expanded: Set<String> = []
    private var recent: [String] { guard let id = model.active?.base.id else { return [] }; return UserDefaults.standard.stringArray(forKey: "recent.folders." + id) ?? [] }
    private func select(_ folder: String) {
        if let id = model.active?.base.id {
            UserDefaults.standard.set(Array(([folder] + recent.filter { $0 != folder }).prefix(3)), forKey: "recent.folders." + id)
            UserDefaults.standard.set(folder, forKey: "folder." + id)
            UserDefaults(suiteName: "group.com.thewayhere.shared")?.set(folder, forKey: "shared.captureFolder")
        }
        onSelect(folder); dismiss()
    }
    var onSelect: (String) -> Void
    private var folders: [String] { (Set(["随手记", "日记", "想法"]).union(model.sourceFolders)).sorted() }
    var body: some View {
        List {
            if !recent.isEmpty { Section("最近使用") { ForEach(recent, id: \.self) { folder in Button(folder) { select(folder) } } } }
            Section("文件夹") { ForEach(folders.filter { folder in !folder.contains("/") || expanded.contains(String(folder.split(separator: "/").dropLast().joined(separator: "/"))) }, id: \.self) { folder in HStack { Button { select(folder) } label: { HStack { Label(String(folder.split(separator: "/").last ?? ""), systemImage: "folder"); Spacer(); if model.folder == folder { Image(systemName: "checkmark").foregroundStyle(Theme.blue) } }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.leading, CGFloat(folder.split(separator: "/").count - 1) * 16) }; if folders.contains(where: { $0.hasPrefix(folder + "/") }) { Button { if expanded.contains(folder) { expanded.remove(folder) } else { expanded.insert(folder) } } label: { Image(systemName: expanded.contains(folder) ? "chevron.down" : "chevron.right").frame(width: 44, height: 44) }.accessibilityLabel(expanded.contains(folder) ? "折叠文件夹" : "展开文件夹") } } } }
            Section("新建文件夹") { TextField("文件夹名称，支持多级目录", text: $newFolder); Button("创建并使用") { model.perform { let name = newFolder.trimmingCharacters(in: .whitespacesAndNewlines); guard !folders.contains(name) else { throw MobileError.invalidData("已有同名文件夹") }; try await model.store?.createFolder(name); select(name) } }.disabled(newFolder.trimmingCharacters(in: .whitespaces).isEmpty) }
        }.navigationTitle("保存位置").navigationBarTitleDisplayMode(.inline).toolbar { Button("完成") { dismiss() } }
    }
}
