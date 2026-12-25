import SwiftUI
import TWHCore

/// The recent letters the Mac wrote, newest first by the day each is about.
struct LettersView: View {
    @EnvironmentObject private var model: AppModel
    private var years: [String] { var seen = Set<String>(); return model.letters.map(\.year).filter { seen.insert($0).inserted } }
    var body: some View {
        List {
            if model.letters.isEmpty {
                if let failure = model.lettersFailure { EmptyMessage(title: "回信暂时无法读取", detail: failure, symbol: "exclamationmark.triangle") }
                else { EmptyMessage(title: "还没有回信", detail: model.active?.library.location == .device ? "迁到 iCloud 并在 Mac 上构建知识库后，回信会出现在这里。" : "回信由 Mac 在构建知识库时写成，同步到这台 iPhone 后出现在这里。", symbol: "envelope") }
            }
            ForEach(years, id: \.self) { year in Section(MobileL10n.format("%@ 年", [year])) {
                ForEach(model.letters.filter { $0.year == year }) { letter in
                    NavigationLink { LetterView(letter: letter) } label: { LetterRow(letter: letter) }
                        .accessibilityIdentifier("letter-" + letter.filename)
                }
            } }
        }.listStyle(.insetGrouped).scrollContentBackground(.hidden).background(Theme.canvas).navigationTitle(Text(MobileL10n.text("近况回信"))).refreshable { await model.refresh() }
    }
}

struct LetterRow: View {
    var letter: LetterSummary
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Image(systemName: "envelope").foregroundStyle(Theme.blue)
                Text(letter.title).font(.body.weight(.medium)).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
            }
            if let excerpt = letter.excerpt { Text(excerpt).font(.subheadline).lineLimit(2).foregroundStyle(.secondary) }
            else if !letter.downloaded { Text("尚未下载 · 打开时从 iCloud 获取").font(.caption2).foregroundStyle(.secondary) }
            Text(letter.day).font(.caption).foregroundStyle(.secondary)
        }.padding(.vertical, 6).accessibilityElement(children: .combine)
    }
}

/// One letter as the Mac wrote it. Read only: nothing here changes what the Mac keeps.
struct LetterView: View {
    @EnvironmentObject private var model: AppModel
    var letter: LetterSummary
    @State private var document: LetterDocument?
    @State private var markdown = ""
    @State private var failure: String?
    @State private var fontSize: Double = 17
    @StateObject private var speaker = ReadAloudSpeaker()
    /// The list's latest view of this letter, so a version rewritten on the Mac reloads the text.
    private var latest: LetterSummary { model.letters.first { $0.path == letter.path } ?? letter }
    /// The days the letter draws on, as its front matter records them.
    private var evidence: String? {
        var days = [document?.properties["Start"], document?.properties["end"]].compactMap { $0 }
        if days.count == 2, days[0] == days[1] { days.removeLast() }
        return days.isEmpty ? nil : days.count == 1 ? MobileL10n.format("依据 %@ 的材料", days) : MobileL10n.format("依据 %@ 至 %@ 的材料", days)
    }
    var body: some View {
        Group {
            if let document {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        Text(document.title).font(.custom("Songti SC", size: 24, relativeTo: .title2)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                        VStack(alignment: .leading, spacing: 6) {
                            Label(MobileL10n.format("写于 %@", [latest.day]), systemImage: "envelope").font(.caption).foregroundStyle(Theme.blue)
                            ForEach([document.properties["lens_name"].map { MobileL10n.format("%@视角", [$0]) }, evidence].compactMap { $0 }, id: \.self) { line in
                                Text(line).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        LetterBody(document: document, fontSize: fontSize)
                    }.padding(20)
                }
            } else if let failure {
                EmptyMessage(title: "打不开这封回信", detail: failure, symbol: "icloud.slash")
                Button("重试") { Task { await load() } }.buttonStyle(.bordered)
            } else {
                ProgressView(letter.downloaded ? "正在读取…" : "正在从 iCloud 下载…")
                Text(letter.downloaded ? "" : "第一次打开需要下载，之后可以离线阅读。").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.bottom, 8).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).background(Theme.canvas)
        .navigationTitle(Text(MobileL10n.text("近况回信"))).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Menu {
                if document != nil {
                    Button { fontSize = max(15, fontSize - 1) } label: { Label("缩小字号", systemImage: "textformat.size.smaller") }.disabled(fontSize <= 15)
                    Button { fontSize = min(28, fontSize + 1) } label: { Label("放大字号", systemImage: "textformat.size.larger") }.disabled(fontSize >= 28)
                    Button { speaker.toggle(document?.spokenText ?? "") } label: { Label(MobileL10n.text(speaker.speaking ? "停止朗读" : "朗读"), systemImage: "speaker.wave.2") }
                    Divider()
                }
                Text(latest.path)
                ShareLink(item: markdown) { Label("导出 Markdown", systemImage: "square.and.arrow.up") }
                Button("复制全文") { UIPasteboard.general.string = markdown }
            } label: { Label("更多", systemImage: "ellipsis") }
        }
        .onDisappear { speaker.stop() }
        .task(id: latest.modifiedAt) { await load() }
    }
    private func load() async {
        do {
            let opened = try await model.record(path: latest.path, modifiedAt: latest.modifiedAt)
            markdown = opened.markdown; document = LetterDocument(markdown: opened.markdown, named: latest.title); failure = nil
        } catch is CancellationError {} catch { failure = error.localizedDescription }
    }
}

/// The letter's prose. Links to other wiki pages read as their words: those pages are not on this phone.
struct LetterBody: View {
    var document: LetterDocument
    var fontSize: CGFloat
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(Array(document.blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case let .heading(level, text):
                    Text(inline(text)).font(Theme.serif(level == 1 ? 22 : 19).weight(.semibold)).fixedSize(horizontal: false, vertical: true).padding(.top, 8).accessibilityAddTraits(.isHeader)
                case let .paragraph(text):
                    Text(inline(text)).font(Theme.serif(fontSize)).lineSpacing(fontSize * 0.8).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                case let .bullets(items):
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text("•").font(Theme.serif(fontSize - 1)).foregroundStyle(Theme.blue).accessibilityHidden(true)
                                Text(inline(item)).font(Theme.serif(fontSize - 1)).lineSpacing((fontSize - 1) * 0.6).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                            }
                        }
                    }
                case let .quote(text):
                    HStack(alignment: .top, spacing: 12) {
                        RoundedRectangle(cornerRadius: 1.5).fill(Theme.blue.opacity(0.4)).frame(width: 3).padding(.vertical, 4).accessibilityHidden(true)
                        Text(inline(text)).font(Theme.serif(fontSize)).italic().foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                    }
                }
            }
        }
    }
    private func inline(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}
