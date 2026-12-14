// swift-tools-version: 6.0
import PackageDescription
import Foundation

// Sparkle, the updater, is linked from its ready-made framework: scripts/fetch-sparkle.sh fetches and checks it
// (run it once before a plain `swift build`); build.sh passes its folder in SPARKLE_FRAMEWORKS.
let sparkle = ProcessInfo.processInfo.environment["SPARKLE_FRAMEWORKS"]
    ?? "\(ProcessInfo.processInfo.environment["HOME"] ?? "~")/Library/Caches/orecut-build/vendor/Sparkle-2.10.1/x"

let package = Package(
    name: "OreCut",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "orecut", targets: ["OreCut"])],
    targets: [
        .executableTarget(name: "OreCut",
            swiftSettings: [.unsafeFlags(["-F", sparkle])],
            linkerSettings: [.linkedFramework("AppKit"), .linkedFramework("WebKit"),
                             .unsafeFlags(["-F", sparkle, "-framework", "Sparkle", "-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])])
    ],
    swiftLanguageModes: [.v5]
)
