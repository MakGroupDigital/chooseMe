// Exposes only public ChooseMe links to iOS's user-driven share sheet.
fn valid_public_url(value: &str) -> bool {
    if value.len() > 2048 || value.chars().any(char::is_control) {
        return false;
    }
    let Ok(url) = tauri::Url::parse(value) else { return false };
    if url.scheme() != "https" || url.host_str() != Some("choosemeapp.gtsarlu.com") ||
       !url.username().is_empty() || url.password().is_some() || url.port().is_some() ||
       url.path() != "/" || url.query().is_some() {
        return false;
    }
    let Some(fragment) = url.fragment() else { return false };
    let suffix = ["/video/", "/athlete/", "/explorer/reportage/"].iter()
        .find_map(|prefix|fragment.strip_prefix(*prefix));
    let Some(id) = suffix else { return false };
    !id.is_empty() && id.len() <= 1024 &&
        id.bytes().all(|c| c.is_ascii_alphanumeric() || b"._~-%".contains(&c))
}

#[cfg(target_os = "ios")]
mod native {
    use std::{collections::HashMap, ffi::CString, sync::{mpsc, Mutex, OnceLock, atomic::{AtomicU64, Ordering}}, time::Duration};
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);
    static COMPLETIONS: OnceLock<Mutex<HashMap<u64,mpsc::SyncSender<i32>>>> = OnceLock::new();
    fn completions() -> &'static Mutex<HashMap<u64,mpsc::SyncSender<i32>>> {
        COMPLETIONS.get_or_init(|| Mutex::new(HashMap::new()))
    }
    unsafe extern "C" {
        fn chooseme_open_legal_url(url:*const std::ffi::c_char, request_id:u64,
            completion:extern "C" fn(u64,i32));
        fn chooseme_share_public_url(url:*const std::ffi::c_char, text:*const std::ffi::c_char,
            request_id:u64, completion:extern "C" fn(u64,i32));
    }
    extern "C" fn received(id:u64,result:i32) {
        if let Ok(mut mapping) = completions().lock() {
            if let Some(tx) = mapping.remove(&id) { let _ = tx.try_send(result); }
        }
    }
    pub fn open_legal(url:String) -> Result<bool,String> {
        let url=CString::new(url).map_err(|_| "Lien invalide")?;
        let id=NEXT_ID.fetch_add(1,Ordering::Relaxed);
        let (tx,rx)=mpsc::sync_channel(1);
        completions().lock().map_err(|_| "Lien indisponible")?.insert(id,tx);
        unsafe { chooseme_open_legal_url(url.as_ptr(),id,received) };
        let result=rx.recv_timeout(Duration::from_secs(20));
        if let Ok(mut mapping)=completions().lock() {mapping.remove(&id);}
        match result { Ok(1)=>Ok(true), Ok(0)=>Ok(false), _=>Err("Impossible d’ouvrir le lien.".into()) }
    }
    pub fn present(url:String,text:String) -> Result<bool,String> {
        let url=CString::new(url).map_err(|_| "Lien invalide")?;
        let text=CString::new(text).map_err(|_| "Texte invalide")?;
        let id=NEXT_ID.fetch_add(1,Ordering::Relaxed);
        let (tx,rx)=mpsc::sync_channel(1);
        completions().lock().map_err(|_| "Partage indisponible")?.insert(id,tx);
        // Objective-C copies C strings synchronously before dispatching to main.
        unsafe { chooseme_share_public_url(url.as_ptr(),text.as_ptr(),id,received) };
        let result=rx.recv_timeout(Duration::from_secs(300));
        if let Ok(mut mapping)=completions().lock() { mapping.remove(&id); }
        match result {
            Ok(1)=>Ok(true),
            Ok(0)=>Ok(false),
            Ok(-2)=>Err("Un partage est déjà en cours.".into()),
            _=>Err("Le partage iOS n’a pas abouti.".into()),
        }
    }
}

#[tauri::command]
pub async fn share_public_url(url:String, text:String) -> Result<bool,String> {
    if !valid_public_url(&url) || text.len()>4096 || text.contains('\0') {
        return Err("Lien ou texte de partage invalide".into());
    }
    #[cfg(target_os="ios")]
    { tauri::async_runtime::spawn_blocking(move || native::present(url,text)).await
          .map_err(|_| "Partage indisponible".to_string())? }
    #[cfg(not(target_os="ios"))]
    { let _=(url,text); Err("Le partage natif est uniquement disponible sur iOS.".into()) }
}

fn valid_legal_url(url:&str)->bool {
    matches!(url,
        "https://www.choosemesport.com/confidentialite" |
        "https://www.choosemesport.com/conditions" |
        "https://www.choosemesport.com/suppression-compte" |
        "mailto:contact@choosemesport.com" |
        "mailto:contact@choosemesport.com?subject=S%C3%A9curit%C3%A9%20du%20compte")
}

#[tauri::command]
pub async fn open_legal_url(url:String)->Result<bool,String>{
    if !valid_legal_url(&url) {return Err("Lien juridique ou assistance non autorisé".into());}
    #[cfg(target_os="ios")]
    { tauri::async_runtime::spawn_blocking(move||native::open_legal(url)).await
          .map_err(|_| "Lien indisponible".to_string())? }
    #[cfg(not(target_os="ios"))]
    {let _=url;Err("Ouverture système uniquement sur iOS.".into())}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legal_and_support_exact_match() {
        for url in ["https://www.choosemesport.com/confidentialite",
            "https://www.choosemesport.com/conditions","https://www.choosemesport.com/suppression-compte",
            "mailto:contact@choosemesport.com",
            "mailto:contact@choosemesport.com?subject=S%C3%A9curit%C3%A9%20du%20compte"] {
            assert!(valid_legal_url(url));
        }
        for url in ["https://www.choosemesport.com/conditions?private-data=x","https://choosemesport.com/conditions",
            "https://evil.test","mailto:someone@other.com",
            "mailto:contact@choosemesport.com?body=private","mailto:contact@choosemesport.com?cc=other@x.com"] {
            assert!(!valid_legal_url(url));
        }
    }
    #[test]
    fn only_public_shares() {
        for fragment in ["/video/a%2Fb", "/athlete/ABC-2", "/explorer/reportage/a"] {
            assert!(valid_public_url(&format!("https://choosemeapp.gtsarlu.com/#{fragment}")));
        }
        for value in [
          "tauri://localhost/#/video/a","http://choosemeapp.gtsarlu.com/#/video/a",
          "https://choosemeapp.gtsarlu.com.evil.test/#/video/a","https://choosemeapp.gtsarlu.com/#/admin/a",
          "https://choosemeapp.gtsarlu.com/?secret=x#/video/a","https://choosemeapp.gtsarlu.com/#/video/",
          "https://user@choosemeapp.gtsarlu.com/#/video/a","https://choosemeapp.gtsarlu.com/#/video/a?secret=x"
        ] { assert!(!valid_public_url(value),"{value}"); }
    }
}
