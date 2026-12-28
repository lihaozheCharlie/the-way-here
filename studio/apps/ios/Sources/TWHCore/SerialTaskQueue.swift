import Foundation

/// Runs asynchronous work one at a time, in the order it was requested. Each request waits
/// only for the request just before it: waiting repeatedly on a task that has already
/// finished would spin the main actor and freeze the app.
public final class SerialTaskQueue {
    private var tail: Task<Void, Never>?
    public init() {}

    @MainActor public func enqueue<T>(_ operation: @escaping @MainActor () async -> T) async -> T {
        let previous = tail
        let task = Task<T, Never> { @MainActor in
            _ = await previous?.value
            return await operation()
        }
        let barrier = Task<Void, Never> { @MainActor in _ = await task.value }
        tail = barrier
        defer { if tail == barrier { tail = nil } }
        return await task.value
    }

    /// Waits for everything queued so far to finish, without queueing more work.
    @MainActor public func drain() async {
        if let current = tail { _ = await current.value }
    }
}
