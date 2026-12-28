fn main() {
    tauri_plugin::Builder::new(&["status", "open_settings"]).ios_path("ios").build();
}
