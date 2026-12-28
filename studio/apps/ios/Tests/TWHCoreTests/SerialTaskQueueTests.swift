import XCTest
@testable import TWHCore

@MainActor final class SerialTaskQueueTests: XCTestCase {
    func testRequestsQueuedWhileOneRunsFinishInOrder() async {
        let queue = SerialTaskQueue()
        var log: [String] = []
        let first = Task { await queue.enqueue {
            log.append("first-start")
            try? await Task.sleep(for: .milliseconds(50))
            log.append("first-end")
            return 1
        } }
        try? await Task.sleep(for: .milliseconds(10))
        let second = Task { await queue.enqueue { log.append("second"); return 2 } }
        try? await Task.sleep(for: .milliseconds(10))
        let third = Task { await queue.enqueue { log.append("third"); return 3 } }
        let r1 = await first.value, r2 = await second.value, r3 = await third.value
        XCTAssertEqual([r1, r2, r3], [1, 2, 3])
        XCTAssertEqual(log, ["first-start", "first-end", "second", "third"])
    }

    func testDrainWaitsForEverythingQueuedBeforeIt() async {
        let queue = SerialTaskQueue()
        var finished = false
        let work = Task { await queue.enqueue {
            try? await Task.sleep(for: .milliseconds(40))
            finished = true
            return ()
        } }
        try? await Task.sleep(for: .milliseconds(10))
        await queue.drain()
        XCTAssertTrue(finished)
        _ = await work.value
    }
}
