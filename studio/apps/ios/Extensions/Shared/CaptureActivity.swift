import ActivityKit
import Foundation

/// The one Live Activity this app shows: a recording in progress on this phone.
struct CaptureActivity: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var stage: String
        var startedAt: Date
        var complete: Bool
        var paused: Bool? = nil
        var elapsed: Int? = nil
    }
}
