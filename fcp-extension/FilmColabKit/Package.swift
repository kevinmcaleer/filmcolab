// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "FilmColabKit",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "FilmColabKit", targets: ["FilmColabKit"])
    ],
    targets: [
        .target(name: "FilmColabKit"),
        .testTarget(name: "FilmColabKitTests", dependencies: ["FilmColabKit"])
    ]
)
