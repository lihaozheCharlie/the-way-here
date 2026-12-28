import SwiftUI
import TWHCore
import LocalAuthentication
import Network
import UIKit
import WidgetKit

/// The one knowledge base this phone captures into and reads from lives in a content folder:
/// in the iPhone shared location on iCloud, which the Mac reads as well, or on this phone until
/// it moves there. No model runs on this phone.
@MainActor final class AppModel: ObservableObject {
    struct Located: Identifiable, Equatable, Sendable {
        var library: DiscoveredLibrary
        var base: KnowledgeBase
        var id: String { base.id }
    }
    enum Modal: String, Identifiable { case recording, writing, history, libraries, settings, search, folder; var id: String { rawValue } }

    @Published var libraries: [Located] = []
    /// Folders in the container whose manifest could not be read.
    @Published var unreadableLibraries: [String] = []
    @Published var active: Located?
    /// The knowledge base being opened right now, so a tap shows progress and cannot start twice.
    @Published private(set) var connecting: String?
    @Published var records: [RecordSummary] = []
    /// The recent letters the Mac wrote into the wiki, the only wiki pages this phone shows.
    @Published var letters: [LetterSummary] = []
    /// Why the letters could not be listed. It is shown where they are listed, not raised every few seconds as an alert.
    @Published var lettersFailure: String?
    @Published var sourceFolders: [String] = []
    @Published var drafts: [Draft] = []
    @Published var trash: [TrashEntry] = []
    @Published var error: String?
    @Published var message: String?
    @Published var refreshing = false
    @Published var online = true
    @Published var locked = false
    @Published var presented: Modal?
    @Published var selectedTab = 0
    @Published var draftText = ""
    @Published var folder = "随手记"
    @Published var draftId = UUID().uuidString.lowercased()
    @Published var onboarding = !UserDefaults.standard.bool(forKey: "onboarding.complete")
    /// iCloud's Documents folder, the shared location the Mac reads as well. Nil while iCloud is unavailable here.
    @Published var container: URL?
    /// True once the first launch lookup finished, so the app does not flash the connection page while the saved library opens.
    @Published private(set) var bootstrapped = false
    @Published var pendingUploads = 0
    @Published var quotaExceeded = false
    @Published private(set) var savingOriginal = false
    /// The text a recording was appended to, kept for a few seconds so joining it can be undone.
    struct RecordingUndo { var knowledgeBaseId: String; var draftId: String; var text: String; var expires: Date }
    @Published var recordingUndo: RecordingUndo?

    /// Set by UI tests: a local folder stands in for the iCloud container.
    let fixtureRoot: URL?
    var accepting: Bool { CommandLine.arguments.contains("--uitest") }
    var invalidAcceptanceConfiguration: Bool { accepting && fixtureRoot == nil }
    var store: KnowledgeBaseStore?
    var history: CaptureHistoryStore?
    private var trashStore: TrashStore?
    private var contents: [String: (modifiedAt: Date, record: Record)] = [:]
    private var pendingURL: URL?
    private var backgroundAt: Date?
    private var bootstrapping = false
    private var lateArrivalScheduled = false
    private var activating = false
    private var activationWaiters: [CheckedContinuation<Void, Never>] = []
    private let refreshQueue = SerialTaskQueue()
    private let monitor = NWPathMonitor()

    init() {
        if CommandLine.arguments.contains("--uitest"), let id = ProcessInfo.processInfo.environment["TWH_UI_TEST_FIXTURE"], MobileProtocol.validID(id) {
            fixtureRoot = FileManager.default.temporaryDirectory.appendingPathComponent("UIFixtures/\(id)")
        } else { fixtureRoot = nil }
        locked = UserDefaults.standard.bool(forKey: "privacy.lock")
        monitor.pathUpdateHandler = { [weak self] path in Task { @MainActor in self?.online = path.status == .satisfied } }
        monitor.start(queue: DispatchQueue(label: "twh.reachability"))
    }
    deinit { monitor.cancel() }

    func perform(_ operation: @escaping () async throws -> Void) { Task { do { try await operation() } catch { self.error = error.localizedDescription } } }
    func finishOnboarding() { UserDefaults.standard.set(true, forKey: "onboarding.complete"); onboarding = false }

    /// Drafts and trash stay on this device, in the folder shared with the extensions.
    private var stateRoot: URL {
        if let fixtureRoot { return fixtureRoot.appendingPathComponent("State") }
        return LibraryLocation.device.systemContainer() ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    }
    private func historyStore(for id: String) throws -> CaptureHistoryStore { try CaptureHistoryStore(directory: stateRoot.appendingPathComponent("CaptureHistory"), knowledgeBaseId: id) }
    private func trashStore(for id: String) -> TrashStore { TrashStore(directory: stateRoot.appendingPathComponent("Trash/" + id)) }
    /// Content folders made on this phone, beside the drafts where the extensions can reach them.
    private var deviceContainer: URL { stateRoot.appendingPathComponent(LibraryLocation.device.folder, isDirectory: true) }

    func bootstrap() async {
        guard !invalidAcceptanceConfiguration else { error = "Acceptance configuration is invalid. Real libraries were not opened."; return }
        guard !locked, !bootstrapping else { return }
        bootstrapping = true; defer { bootstrapping = false; bootstrapped = true }
        do {
            if let fixtureRoot {
                let cloud = ProcessInfo.processInfo.environment["TWH_UI_TEST_CLOUD"]
                if cloud == "late" {
                    // iCloud delivers what the Mac just moved after a while: the stand-in container starts out empty.
                    let late = fixtureRoot.appendingPathComponent("LateDocuments", isDirectory: true)
                    try FileManager.default.createDirectory(at: late, withIntermediateDirectories: true)
                    if !lateArrivalScheduled { lateArrivalScheduled = true; try UITestFixtures.arriveLate(at: fixtureRoot, into: late) }
                    container = late
                } else {
                    try UITestFixtures.install(at: fixtureRoot)
                    container = cloud == "off" ? nil : fixtureRoot.appendingPathComponent("Documents")
                }
            } else {
                // Container discovery may block on the OS; keep it off the main actor.
                var found = await Task.detached(priority: .userInitiated) { LibraryLocation.iCloud.root }.value
                if found == nil {
                    // iCloud can need a moment right after launch; one retry keeps a slow start from looking disconnected.
                    try? await Task.sleep(for: .milliseconds(400))
                    found = await Task.detached(priority: .userInitiated) { LibraryLocation.iCloud.root }.value
                }
                container = found
                if let found {
                    try FileManager.default.createDirectory(at: found, withIntermediateDirectories: true)
                    try await LibraryDiscovery.downloadManifests(under: found)
                }
            }
            try await discover()
            let savedID = UserDefaults.standard.string(forKey: "active.knowledgeBase"), savedDirectory = UserDefaults.standard.string(forKey: "active.library")
            let wanted = libraries.first { $0.base.id == savedID && $0.library.directory == savedDirectory } ?? libraries.first { $0.base.id == savedID } ?? libraries.first
            if let wanted {
                if active?.id == wanted.id && active?.library == wanted.library { await refresh() } else { try await activate(wanted) }
            } else if let active, savedID == active.base.id, container == nil || unreadableLibraries.contains(active.library.directory) {
                // iCloud has not delivered the manifest yet; keep the open library instead of dropping it.
            } else {
                // Nothing the Mac shared yet, or the shared folder went away.
                try await clearLibrary()
            }
        } catch is CancellationError { } catch { self.error = error.localizedDescription }
    }

    /// Lets go of the open library. Drafts and trash stay on this phone; the lists go with it.
    private func clearLibrary() async throws {
        if active != nil { try await saveDraft() }
        active = nil; store = nil; history = nil; trashStore = nil
        records = []; letters = []; lettersFailure = nil; sourceFolders = []; drafts = []; trash = []; contents = [:]; pendingUploads = 0
        draftText = ""; draftId = UUID().uuidString.lowercased(); folder = "随手记"
        presented = nil
        publishSystemEntries()
    }

    /// Reads both locations. Reading iCloud-backed files can block, so this stays off the main actor.
    func discover() async throws {
        let iCloud = container, device = deviceContainer
        let (found, problems) = try await Task.detached(priority: .userInitiated) {
            var found: [Located] = [], problems: [String] = []
            for (root, location) in [(iCloud, LibraryLocation.iCloud), (device, .device)] {
                guard let root else { continue }
                let scan = try LibraryDiscovery.scan(under: root, location: location)
                found += scan.libraries.flatMap { library in library.manifest.bases.map { Located(library: library, base: $0) } }
                problems += scan.problems
            }
            return (found, problems)
        }.value
        unreadableLibraries = problems
        // A copy still on this phone for a knowledge base already in iCloud is a move that stopped before cleanup.
        libraries = found.filter { located in located.library.location == .iCloud || !found.contains { $0.base.id == located.base.id && $0.library.location == .iCloud } }
    }

    /// Makes a knowledge base where this phone keeps them: the shared location when iCloud is available here, this phone otherwise.
    func createLibrary(named name: String) async throws {
        let location: LibraryLocation = container == nil ? .device : .iCloud
        let root = container ?? deviceContainer
        let created = try await Task.detached(priority: .userInitiated) { try LibraryCreation.create(named: name, under: root, location: location) }.value
        try await discover()
        guard let located = libraries.first(where: { $0.library == created }) else { throw MobileError.unavailable("知识库没有创建成功，请重试。") }
        try await activate(located)
    }

    /// Moves the open library from this phone into the shared location. The copy opens before the original goes.
    func moveToICloud() async throws {
        guard let active, active.library.location == .device else { return }
        guard let container else { throw MobileError.unavailable("iCloud 还没有开启。请在系统设置登录 Apple 账号，并为 The Way Here 开启 iCloud Drive。") }
        try await saveDraft()
        let source = active.library
        let moved = try await Task.detached(priority: .userInitiated) { try LibraryCreation.copy(source, to: container) }.value
        try await discover()
        guard let located = libraries.first(where: { $0.library == moved }) else { throw MobileError.unavailable("知识库没有打开成功，本机的内容已保留。") }
        try await activate(located)
        try await Task.detached(priority: .userInitiated) { try FileManager.default.removeItem(at: source.root) }.value
        message = "已迁到 iCloud"
    }

    @discardableResult func activate(_ located: Located) async throws -> Bool {
        // Opening one library at a time: a second request waits for the first instead of racing it.
        while activating { await withCheckedContinuation { activationWaiters.append($0) } }
        activating = true
        connecting = located.id
        defer {
            connecting = nil; activating = false
            let waiting = activationWaiters; activationWaiters = []
            waiting.forEach { $0.resume() }
        }
        error = nil
        // Passes still running belong to the previous library; they must not refill these lists.
        await refreshQueue.drain()
        let next = try KnowledgeBaseStore(root: located.library.root, base: located.base)
        let nextHistory = try historyStore(for: located.base.id), nextTrash = trashStore(for: located.base.id)
        // A draft belongs to the library that is open now. Without one there is nowhere to save it,
        // so opening the first library must not stop over leftover text.
        if active != nil, history != nil, (!draftText.isEmpty || drafts.contains(where: { $0.id == draftId && $0.status != "discarded" })) { try await saveDraft() }
        let previous = (active: active, store: store, records: records, letters: letters, lettersFailure: lettersFailure, folders: sourceFolders, drafts: drafts, trash: trash, pendingUploads: pendingUploads, contents: contents, text: draftText, draftId: draftId, folder: folder)
        active = located; store = next; history = nextHistory; trashStore = nextTrash
        contents = [:]; records = []; letters = []; lettersFailure = nil; sourceFolders = []; drafts = []; trash = []; pendingUploads = 0
        draftText = ""; draftId = UUID().uuidString.lowercased(); folder = UserDefaults.standard.string(forKey: "folder.\(located.base.id)") ?? "随手记"
        guard await refresh() else {
            let reason = error ?? "知识库没有打开成功，原来的内容与草稿已保留。"
            // A library that will not open must not replace the one already showing.
            if let shown = previous.active {
                active = shown; store = previous.store; records = previous.records; letters = previous.letters; lettersFailure = previous.lettersFailure; sourceFolders = previous.folders; drafts = previous.drafts; trash = previous.trash; pendingUploads = previous.pendingUploads; contents = previous.contents
                draftText = previous.text; draftId = previous.draftId; folder = previous.folder
                history = try historyStore(for: shown.base.id); trashStore = trashStore(for: shown.base.id)
            } else {
                active = nil; store = nil; history = nil; trashStore = nil
                records = []; letters = []; lettersFailure = nil; sourceFolders = []; drafts = []; trash = []; contents = [:]; pendingUploads = 0
                draftText = previous.text; draftId = previous.draftId; folder = previous.folder
            }
            throw MobileError.unavailable(reason)
        }
        UserDefaults.standard.set(located.base.id, forKey: "active.knowledgeBase")
        UserDefaults.standard.set(located.library.directory, forKey: "active.library")
        return true
    }

    @discardableResult func refresh() async -> Bool {
        guard !locked, active != nil, store != nil else { return false }
        // A pass already running began before this call. Wait for it in order, then run this one.
        return await refreshQueue.enqueue { [weak self] in
            guard let self, !self.locked, let active = self.active, let store = self.store else { return false }
            return await self.pass(active: active, store: store)
        }
    }
    private func pass(active: Located, store: KnowledgeBaseStore) async -> Bool {
        refreshing = true; defer { refreshing = false }
        do {
            let history = self.history, trashStore = self.trashStore
            try await trashStore?.purgeExpired()
            // The pass runs every few seconds; an unchanged list must not redraw what is being read.
            let listed = try await store.recordSummaries()
            let folders = try await store.folders(containing: listed)
            // Letters are read-only and secondary: when they cannot be listed, the records above stay and the
            // pass still succeeds, so opening a library does not fail over them.
            var lettersResult: Result<[LetterSummary], Error>?
            do { lettersResult = .success(try await store.letterSummaries()) } catch is CancellationError {} catch { lettersResult = .failure(error) }
            let currentDrafts = (try await history?.drafts()) ?? []
            let currentTrash = (try await trashStore?.entries()) ?? []
            let status = try await store.uploadStatus(of: currentDrafts.compactMap { $0.savedPath })
            // The Mac owns the registration: follow a renamed library, and let go when one is gone.
            let current = try await store.manifest()
            guard self.active?.id == active.id, self.store?.root == store.root else { return false }
            if listed != records { records = listed }
            sourceFolders = folders
            switch lettersResult {
            case .success(let written): if written != letters { letters = written }; lettersFailure = nil
            case .failure(let failure): lettersFailure = failure.localizedDescription
            case nil: break
            }
            drafts = currentDrafts
            trash = currentTrash
            pendingUploads = status.pending; quotaExceeded = status.quotaExceeded
            guard let latest = current.bases.first(where: { $0.id == active.base.id }) else {
                try await clearLibrary()
                self.error = "这个知识库已不在 Mac 的清单里，它可能已被移走。请重新选择知识库。"
                return false
            }
            if latest != active.base { self.active?.base = latest; self.store = try KnowledgeBaseStore(root: active.library.root, base: latest) }
            publishSystemEntries()
            return true
        } catch is CancellationError { return false } catch {
            if self.active?.id == active.id, self.store?.root == store.root { self.error = error.localizedDescription }
            return false
        }
    }

    /// `kind` marks a draft as spoken; without it the draft keeps the kind it already had.
    func saveDraft(kind: String? = nil) async throws {
        guard let history, let active else { throw MobileError.unavailable("请先打开一个知识库。") }
        if draftText.isEmpty && !drafts.contains(where: { $0.id == draftId }) { return }
        var draft = drafts.first(where: { $0.id == draftId }) ?? Draft(knowledgeBaseId: active.base.id, text: draftText, folder: folder, id: draftId)
        draft.text = draftText; draft.folder = folder; draft.updatedAt = MobileProtocol.timestamp()
        if let kind { draft.kind = kind }
        if draftText.isEmpty { draft.status = "discarded" }
        else if draft.status == "discarded" { draft.status = nil }
        try await history.save(draft)
        // The history and its counts read this list; the next pass is seconds away.
        drafts = [draft] + drafts.filter { $0.id != draft.id }
        UserDefaults.standard.set(folder, forKey: "folder.\(active.base.id)")
    }

    func saveOriginal() async throws {
        guard let store, let history, let active else { throw MobileError.unavailable("请先打开一个知识库。") }
        guard !savingOriginal else { return }
        savingOriginal = true; defer { savingOriginal = false }
        let text = draftText, folder = folder, id = draftId
        let path = try await store.saveOriginal(text: text, folder: folder)
        var draft = drafts.first(where: { $0.id == draftId }) ?? Draft(knowledgeBaseId: active.base.id, text: text, folder: folder, id: id)
        draft.text = text; draft.folder = folder; draft.status = "saved"; draft.savedPath = path; draft.updatedAt = MobileProtocol.timestamp()
        try await history.save(draft)
        UserDefaults.standard.set(folder, forKey: "folder.\(active.base.id)")
        if self.active?.id == active.base.id { draftText = ""; draftId = UUID().uuidString.lowercased(); message = "原文已保存"; await refresh() }
    }

    /// Writes the editor text and every kept draft into the knowledge base together, so notes
    /// gathered during the day can be saved in one go at night.
    @discardableResult func saveAllDrafts() async throws -> Int {
        guard let store, let history, let active else { throw MobileError.unavailable("请先打开一个知识库。") }
        guard !savingOriginal else { return 0 }
        savingOriginal = true; defer { savingOriginal = false }
        if !draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { try await saveDraft() }
        let pending = drafts.filter { isCapture($0) && captureStatus($0) == "draft" && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.knowledgeBaseId == active.base.id }
        guard !pending.isEmpty else { return 0 }
        for item in pending {
            let target = item.folder.trimmingCharacters(in: .whitespaces).isEmpty ? "随手记" : item.folder
            let path = try await store.saveOriginal(text: item.text, folder: target)
            var saved = item
            saved.folder = target; saved.status = "saved"; saved.savedPath = path; saved.updatedAt = MobileProtocol.timestamp()
            try await history.save(saved)
            drafts = [saved] + drafts.filter { $0.id != saved.id }
        }
        if self.active?.id == active.base.id {
            draftText = ""; draftId = UUID().uuidString.lowercased(); folder = UserDefaults.standard.string(forKey: "folder.\(active.base.id)") ?? "随手记"
            await refresh()
        }
        return pending.count
    }

    func restoreCapture(_ draft: Draft, edit: Bool) async throws {
        guard let active, draft.knowledgeBaseId == active.base.id else { throw MobileError.unavailable("请先切回记录所属的知识库，再继续编辑。") }
        if draftId != draft.id { try await saveDraft() }
        draftText = draft.text; draftId = draft.id; folder = draft.folder
        selectedTab = 0; presented = edit ? .writing : nil
    }

    /// Removing a history entry also deletes its record. Both stay recoverable for 30 days.
    func discardCapture(_ draft: Draft) async throws {
        let listed = try await store?.recordSummaries() ?? []
        if let path = draft.savedPath, let store, let trashStore, listed.contains(where: { $0.path == path }) {
            try await trashStore.add(path: path, bytes: try await store.read(path))
            try await store.remove(path)
        }
        try await history?.remove(id: draft.id)
        if active?.id == draft.knowledgeBaseId, draftId == draft.id { draftText = ""; draftId = UUID().uuidString.lowercased() }
        await refresh()
    }

    func delete(_ record: RecordSummary) async throws {
        guard let store, let trashStore else { return }
        try await trashStore.add(path: record.path, bytes: try await store.read(record.path))
        try await store.remove(record.path)
        await refresh()
    }
    func restore(_ entry: TrashEntry) async throws {
        guard let store, let trashStore else { return }
        _ = try await trashStore.restore(entry, into: store)
        await refresh()
    }

    /// Opens a record or a letter, downloading it from iCloud first when needed. Already-read text
    /// is reused until its change date moves.
    func record(path: String, modifiedAt: Date) async throws -> Record {
        guard let store else { throw MobileError.unavailable("请先打开一个知识库。") }
        if let cached = contents[path], cached.modifiedAt == modifiedAt { return cached.record }
        let record = try await store.record(path)
        contents[path] = (modifiedAt, record)
        return record
    }
    func record(_ summary: RecordSummary) async throws -> Record { try await record(path: summary.path, modifiedAt: summary.modifiedAt) }
    /// What full-text search may look through: every record already on this phone.
    func searchableRecords() async throws -> [Record] {
        var result: [Record] = []
        for summary in records where summary.downloaded && !summary.isConflictCopy {
            if let record = try? await record(summary) { result.append(record) }
        }
        return result
    }

    func undoRecording() async throws {
        guard let undo = recordingUndo, undo.expires > Date() else { recordingUndo = nil; return }
        var draft = drafts.first { $0.id == undo.draftId } ?? Draft(knowledgeBaseId: undo.knowledgeBaseId, folder: folder, id: undo.draftId)
        draft.text = undo.text; draft.updatedAt = MobileProtocol.timestamp()
        draft.status = undo.text.isEmpty ? "discarded" : nil
        try await history?.save(draft)
        if active?.id == undo.knowledgeBaseId { draftText = undo.text }
        recordingUndo = nil
    }

    func handleURL(_ url: URL) {
        guard !invalidAcceptanceConfiguration, url.scheme == "thewayhere" else { return }
        if locked || active == nil || onboarding { deferURL(url); return }
        if !accepting {
            if UserDefaults.standard.string(forKey: "launch.url") == url.absoluteString { UserDefaults.standard.removeObject(forKey: "launch.url") }
            let shared = UserDefaults(suiteName: "group.com.thewayhere.shared")
            if shared?.string(forKey: "intent.pendingURL") == url.absoluteString { shared?.removeObject(forKey: "intent.pendingURL") }
        }
        switch url.host {
        case "record": presented = .recording
        case "write": presented = .writing
        case "home": selectedTab = 0; presented = nil
        default: break
        }
    }
    private func deferURL(_ url: URL) {
        // Tests may consume an intent they delivered themselves, never the user's saved one.
        if accepting { pendingURL = url } else { UserDefaults.standard.set(url.absoluteString, forKey: "launch.url") }
    }
    func processPendingURL() {
        guard !locked, !onboarding, active != nil else { return }
        let value = accepting ? pendingURL?.absoluteString : UserDefaults(suiteName: "group.com.thewayhere.shared")?.string(forKey: "intent.pendingURL") ?? UserDefaults.standard.string(forKey: "launch.url")
        guard let value, let url = URL(string: value) else { return }
        if !accepting {
            UserDefaults(suiteName: "group.com.thewayhere.shared")?.removeObject(forKey: "intent.pendingURL")
            UserDefaults.standard.removeObject(forKey: "launch.url")
        } else { pendingURL = nil }
        handleURL(url)
    }

    func unlock() async {
        let context = LAContext()
        do { if try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "打开你的生活记录") { locked = false; await bootstrap() } } catch { self.error = error.localizedDescription }
    }
    func enteredBackground() { backgroundAt = Date() }
    func enteredForeground() {
        guard !invalidAcceptanceConfiguration else { return }
        if UserDefaults.standard.bool(forKey: "privacy.lock"), let backgroundAt, Date().timeIntervalSince(backgroundAt) >= Double(UserDefaults.standard.integer(forKey: "privacy.lockMinutes") * 60) { lock() }
        if !locked { Task { await bootstrap(); processPendingURL() } }
    }
    /// Nothing stays open above the lock: a sheet may be showing a record or a recording.
    private func lock() { locked = true; presented = nil }

    /// What the widget, the share extension and the Home Screen shortcuts read.
    private func publishSystemEntries() {
        guard !accepting else { return }
        let shared = UserDefaults(suiteName: "group.com.thewayhere.shared")
        let defaults = UserDefaults.standard
        let hidePreview = defaults.object(forKey: "privacy.hidePreview") as? Bool ?? true
        shared?.set(active != nil, forKey: "widget.configured")
        shared?.set(hidePreview ? "给此刻留一段话" : records.first?.title ?? "给此刻留一段话", forKey: "widget.title")
        shared?.set(defaults.string(forKey: "language.interface") ?? "system", forKey: "language.interface")
        // The extension resolves these against the location's own container; no absolute path is kept.
        shared?.set(active?.library.location.rawValue, forKey: "shared.libraryLocation")
        shared?.set(active?.library.directory, forKey: "shared.libraryDirectory")
        shared?.set(active?.base.id, forKey: "shared.knowledgeBaseId")
        shared?.set(defaults.string(forKey: "folder." + (active?.base.id ?? "")) ?? "随手记", forKey: "shared.captureFolder")
        UIApplication.shared.shortcutItems = [
            UIApplicationShortcutItem(type: "thewayhere://record", localizedTitle: MobileL10n.text("说一段"), localizedSubtitle: nil, icon: UIApplicationShortcutIcon(systemImageName: "mic"), userInfo: nil),
            UIApplicationShortcutItem(type: "thewayhere://write", localizedTitle: MobileL10n.text("写一段"), localizedSubtitle: nil, icon: UIApplicationShortcutIcon(systemImageName: "square.and.pencil"), userInfo: nil),
        ]
        WidgetCenter.shared.reloadAllTimelines()
    }
}
