import SwiftUI
import TWHCore
import UIKit

struct CaptureHistoryDetail: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let draft: Draft
    @State private var deleting = false
    private var saved: RecordSummary? { model.records.first { $0.path == draft.savedPath } }
    private var deleteTitle: LocalizedStringKey { model.captureStatus(draft) == "saved" ? "删除这条记录？原始文件会在最近删除保留 30 天。" : "删除这条草稿？只删除这台 iPhone 上的草稿。" }
    var body: some View {
        Screen {
            Text(draft.text).font(Theme.serif(17)).textSelection(.enabled)
            Paper {
                Text("记录状态").font(.headline)
                Label(MobileL10n.format("更新于 %@", [MobileProtocol.displayTime(draft.updatedAt)]), systemImage: "clock")
                Text(model.captureStatus(draft) == "saved"
                     ? MobileL10n.text(model.active?.library.location == .device ? "原文已保存在这台 iPhone 上。迁到 iCloud 后，Mac 才能读到并构建。" : "原文已交给 iCloud。整理和 Wiki 构建在 Mac 上进行。")
                     : MobileL10n.text("还只是草稿，没有写入知识库。")).font(.footnote).foregroundStyle(.secondary)
            }
            if model.captureStatus(draft) == "draft" {
                Button("继续编辑") { model.perform { try await model.restoreCapture(draft, edit: true) } }.buttonStyle(PrimaryButton())
                Button("只存原文") { model.perform { try await model.restoreCapture(draft, edit: false); try await model.saveOriginal() } }.buttonStyle(SecondaryButton())
            } else if let saved {
                NavigationLink("查看记录") { RecordView(record: saved) }
            } else {
                Text("记录文件已不在本机上次看到的位置，它可能已在 Mac 上被移动或删除。").font(.footnote).foregroundStyle(.secondary)
            }
        }.navigationTitle("历史详情")
            .toolbar { Menu("更多", systemImage: "ellipsis") { Button("复制") { UIPasteboard.general.string = draft.text }; Button("删除", role: .destructive) { deleting = true } } }
            .confirmationDialog(deleteTitle, isPresented: $deleting) { Button("删除", role: .destructive) { model.perform { try await model.discardCapture(draft); dismiss() } } }
    }
}
