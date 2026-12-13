// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DevsweepBar",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "DevsweepBar",
            path: "Sources",
            exclude: ["Info.plist"]
        )
    ]
)
