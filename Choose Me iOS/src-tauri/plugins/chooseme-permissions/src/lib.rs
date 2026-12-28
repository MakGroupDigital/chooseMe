use tauri::{plugin::{Builder,TauriPlugin},Runtime};
#[cfg(target_os="ios")]
use tauri::{Manager,Webview,plugin::PluginHandle};
#[cfg(target_os="ios")]
tauri::ios_plugin_binding!(init_plugin_chooseme_permissions);
#[cfg(target_os="ios")]
struct PermissionBridge<R:Runtime>(PluginHandle<R>);
#[cfg(target_os="ios")]
async fn run<R:Runtime>(webview:Webview<R>,method:&str)->Result<serde_json::Value,String>{
 if webview.label()!="main"{return Err("NATIVE_UNAVAILABLE".into());}
 let handle=webview.state::<PermissionBridge<R>>().inner().0.clone();
 handle.run_mobile_plugin_with_webview_async(&webview,method,serde_json::json!({})).await.map_err(|_|"NATIVE_FAILED".into())
}
#[tauri::command]
async fn status<R:Runtime>(webview:tauri::Webview<R>)->Result<serde_json::Value,String>{
 #[cfg(target_os="ios")]{run(webview,"status").await}
 #[cfg(not(target_os="ios"))]{let _=webview;Err("NATIVE_UNAVAILABLE".into())}
}
#[tauri::command]
async fn open_settings<R:Runtime>(webview:tauri::Webview<R>)->Result<serde_json::Value,String>{
 #[cfg(target_os="ios")]{run(webview,"openSettings").await}
 #[cfg(not(target_os="ios"))]{let _=webview;Ok(serde_json::json!({"opened":false}))}
}
pub fn init<R:Runtime>()->TauriPlugin<R>{
 Builder::new("chooseme-permissions")
 .invoke_handler(tauri::generate_handler![status,open_settings])
 .setup(|app,api|{
   #[cfg(target_os="ios")]{let handle=api.register_ios_plugin(init_plugin_chooseme_permissions)?;app.manage(PermissionBridge(handle));}
   #[cfg(not(target_os="ios"))]{let _=(app,api);}
   Ok(())
 }).build()
}
