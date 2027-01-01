// swift-tools-version:5.10
import PackageDescription

// `tools/shared.sh` has to run once before: it brings the icons, the stars and the shared words from `extension/`.
let settings: [SwiftSetting] = [.enableUpcomingFeature("BareSlashRegexLiterals")]
let package = Package(
    name: "FnqPhone",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "FnqKit", targets: ["FnqKit"]),
        .library(name: "FnqApp", targets: ["FnqApp"]),
    ],
    targets: [
        .target(name: "FnqKit", resources: [.copy("Resources/words"), .copy("Resources/shared")], swiftSettings: settings),
        .target(name: "FnqApp", dependencies: ["FnqKit"], swiftSettings: settings),
        // Tests as a program: the command line tools have neither XCTest nor Testing.
        .executableTarget(name: "fnq-checks", dependencies: ["FnqKit", "FnqApp"], swiftSettings: settings),
    ]
)
