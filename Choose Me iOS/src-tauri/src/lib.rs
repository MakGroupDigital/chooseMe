mod media_native;
mod compliance_native;
mod ios_share;
mod local_music;
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_chooseme_auth::init())
    .plugin(tauri_plugin_chooseme_permissions::init())
    .invoke_handler(tauri::generate_handler![media_native::sign_media_upload, compliance_native::compliance_request, ios_share::share_public_url, ios_share::open_legal_url, local_music::native_music_begin, local_music::native_music_append, local_music::native_music_read, local_music::native_music_dispose, local_music::native_music_run])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
