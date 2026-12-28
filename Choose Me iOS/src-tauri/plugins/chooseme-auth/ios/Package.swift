// swift-tools-version:5.7
import PackageDescription
let package = Package(
    name: "tauri-plugin-chooseme-auth",
    platforms: [.iOS(.v15)],
    products: [.library(name: "tauri-plugin-chooseme-auth", type: .static, targets: ["tauri-plugin-chooseme-auth"])],
    dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
    targets: [.target(name: "tauri-plugin-chooseme-auth", dependencies: [.byName(name: "Tauri")], path: "Sources")]
)
