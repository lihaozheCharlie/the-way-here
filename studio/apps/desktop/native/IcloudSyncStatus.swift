import Foundation

// Counts what iCloud has uploaded from a folder. The desktop app carries no iCloud entitlement,
// and needs none: the per-file upload flags of iCloud Drive are readable by any process.
// Usage: icloud-sync-status <directory>. One JSON line, then exit.
let uploadFlags: Set<URLResourceKey> = [.isUbiquitousItemKey, .ubiquitousItemIsUploadedKey, .ubiquitousItemIsUploadingKey]
let kind: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey]

func emit(_ value: [String: Any], code: Int32) -> Never {
    if let data = try? JSONSerialization.data(withJSONObject: value) {
        FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
    }
    exit(code)
}

guard CommandLine.arguments.count == 2 else { emit(["error": "usage: icloud-sync-status <directory>"], code: 2) }
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
// An absent folder enumerates to nothing; that is not "everything is uploaded".
guard (try? root.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true, let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(kind), options: [], errorHandler: nil) else {
    emit(["error": "cannot read " + root.path], code: 2)
}
let files = (enumerator.allObjects as? [URL] ?? []).filter { url in
    // Symlinks carry their own state, and following one could touch a file outside the folder.
    guard let values = try? url.resourceValues(forKeys: kind) else { return false }
    return values.isDirectory != true && values.isSymbolicLink != true
}
final class Tally {
    enum State { case uploaded, uploading, pending, notSynced, unreadable }
    private let lock = NSLock()
    private var counts: [State: Int] = [:]
    var total: Int { counts.values.reduce(0, +) }
    func add(_ state: State) { lock.lock(); counts[state, default: 0] += 1; lock.unlock() }
    subscript(state: State) -> Int { lock.lock(); defer { lock.unlock() }; return counts[state] ?? 0 }
}
let tally = Tally()
// Each flag is a round trip to the file provider, so the wait is in the latency, not the work.
DispatchQueue.concurrentPerform(iterations: files.count) { index in
    // Reading these flags never downloads a file; a file iCloud has not materialised still answers.
    guard let values = try? files[index].resourceValues(forKeys: uploadFlags) else { tally.add(.unreadable); return }
    // A folder outside iCloud Drive, or a Mac whose iCloud Drive is off, has nothing to upload.
    guard values.isUbiquitousItem == true else { tally.add(.notSynced); return }
    if values.ubiquitousItemIsUploaded == true { tally.add(.uploaded) }
    else if values.ubiquitousItemIsUploading == true { tally.add(.uploading) }
    else { tally.add(.pending) }
}
emit(["total": tally.total, "uploaded": tally[.uploaded], "uploading": tally[.uploading], "pending": tally[.pending], "notSynced": tally[.notSynced], "unreadable": tally[.unreadable]], code: 0)
