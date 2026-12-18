import TWHCore

extension AppModel {
    /// Text and voice drafts are the ones the capture history shows.
    func isCapture(_ draft: Draft) -> Bool { draft.kind == "text" || draft.kind == "voice" }
    func captureStatus(_ draft: Draft) -> String { ["saved", "discarded"].contains(draft.status ?? "") ? draft.status! : "draft" }
    /// Whether a saved capture came from this phone's microphone rather than its keyboard.
    func spoken(_ record: RecordSummary) -> Bool { drafts.contains { $0.savedPath == record.path && $0.kind == "voice" } }
}
