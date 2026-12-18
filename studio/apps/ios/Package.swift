// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "TheWayHereMobile",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "TWHCore", targets: ["TWHCore"])],
    targets: [.target(name: "TWHCore"), .testTarget(name: "TWHCoreTests", dependencies: ["TWHCore"])]
)
