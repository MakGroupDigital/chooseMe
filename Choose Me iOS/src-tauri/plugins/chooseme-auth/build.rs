fn main() {
    tauri_plugin::Builder::new(&["status", "google", "apple", "apple_deletion"])
        .ios_path("ios")
        .build();
}
