// swift-tools-version:5.7
import PackageDescription
let package = Package(
 name: "tauri-plugin-chooseme-permissions", platforms: [.iOS(.v15)],
 products: [.library(name: "tauri-plugin-chooseme-permissions", type: .static, targets: ["tauri-plugin-chooseme-permissions"])],
 dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
 targets: [.target(name: "tauri-plugin-chooseme-permissions", dependencies: [.byName(name: "Tauri")], path: "Sources")]
)
