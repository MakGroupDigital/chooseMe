// Local media bridge. Only bounded bytes explicitly passed by the main webview,
// no filesystem browsing, URLs, user paths, network, or library permissions.
use serde::Serialize;
const CHUNK: usize = 256 * 1024;
const MAX_AUDIO: u64 = 100 * 1024 * 1024;
const MAX_VIDEO: u64 = 150 * 1024 * 1024;
const MAX_OUTPUT: u64 = 200 * 1024 * 1024;
fn allowed_ext(kind: &str, ext: &str) -> bool {
    match kind {
        "music" => matches!(ext,"m4a"|"mp3"|"wav"|"aac"|"mp4"|"mov"|"m4v"|"caf"|"aif"|"aiff"),
        "video" => matches!(ext,"mp4"|"mov"|"m4v"),
        _ => false
    }
}
fn valid_mix(start:f64,length:f64,original:f64,music:f64)->bool {
    start.is_finite() && (0.0..600.0).contains(&start) && length.is_finite() && length > 0.02 && length <= 600.0 &&
    original.is_finite() && (0.0..=1.0).contains(&original) && music.is_finite() && (0.0..=1.0).contains(&music)
}
#[derive(Serialize)]
pub struct LocalResult { size:u64, duration:f64 }
#[cfg(target_os="ios")]
mod native {
    use super::*;
    use base64::{Engine as _,engine::general_purpose::STANDARD};
    use std::{collections::HashMap,ffi::CString,fs::{self,OpenOptions},io::{Read,Write,Seek,SeekFrom},
        os::unix::fs::{DirBuilderExt,OpenOptionsExt},path::PathBuf,sync::{Mutex,OnceLock,mpsc,atomic::{AtomicU64,Ordering}},time::{Duration,SystemTime,UNIX_EPOCH}};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    static ROOT: OnceLock<Result<PathBuf,String>> = OnceLock::new();
    static ENTRIES: OnceLock<Mutex<HashMap<u64,Entry>>> = OnceLock::new();
    static CALLS: OnceLock<Mutex<HashMap<u64,mpsc::Sender<(i32,f64)>>>> = OnceLock::new();
    fn entries()->&'static Mutex<HashMap<u64,Entry>> { ENTRIES.get_or_init(||Mutex::new(HashMap::new())) }
    fn calls()->&'static Mutex<HashMap<u64,mpsc::Sender<(i32,f64)>>> { CALLS.get_or_init(||Mutex::new(HashMap::new())) }
    struct Entry { dir:PathBuf,input:PathBuf,output:PathBuf,kind:String,expected:u64,written:u64,busy:Option<u64>,disposed:bool,result:Option<u64> }
    unsafe extern "C" {
        fn chooseme_music_extract(input:*const std::ffi::c_char,output:*const std::ffi::c_char,id:u64,cb:extern "C" fn(u64,i32,f64));
        fn chooseme_music_mix(video:*const std::ffi::c_char,music:*const std::ffi::c_char,output:*const std::ffi::c_char,start:f64,length:f64,original:f64,volume:f64,id:u64,cb:extern "C" fn(u64,i32,f64));
        fn chooseme_music_cancel(id:u64);
    }
    fn root()->Result<PathBuf,String>{
        ROOT.get_or_init(|| {
            let base=std::env::temp_dir().join("chooseme-local-music-v1");
            match fs::symlink_metadata(&base) {
                Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {
                    // This directory is dedicated solely to this bridge; purge abandoned jobs on new process only.
                    for child in fs::read_dir(&base).map_err(|_|"Stockage temporaire indisponible")? {
                        let child=child.map_err(|_|"Stockage temporaire indisponible")?;
                        if child.file_name().to_string_lossy().starts_with("session-") {
                            let ty=child.file_type().map_err(|_|"Stockage temporaire indisponible")?;
                            if ty.is_dir() && !ty.is_symlink(){ let _=fs::remove_dir_all(child.path()); }
                        }
                    }
                },
                Ok(_) => return Err("Stockage temporaire invalide".into()),
                Err(e) if e.kind()==std::io::ErrorKind::NotFound => { fs::DirBuilder::new().mode(0o700).create(&base).map_err(|_|"Stockage temporaire indisponible")?; },
                Err(_) => return Err("Stockage temporaire indisponible".into())
            }
            let stamp=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"Horloge invalide")?.as_nanos();
            let dir=base.join(format!("session-{}-{}",std::process::id(),stamp));
            fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_|"Stockage temporaire indisponible")?;
            Ok(dir)
        }).clone()
    }
    fn erase(e:Entry){let _=fs::remove_dir_all(e.dir);}
    pub fn begin(kind:String,bytes:u64,ext:String)->Result<u64,String>{
        let max=if kind=="music"{MAX_AUDIO}else{MAX_VIDEO};
        if bytes==0 || bytes>max || !allowed_ext(&kind,&ext){return Err("Format ou taille non pris en charge".into());}
        let mut map=entries().lock().map_err(|_|"Musique indisponible")?;
        if map.len()>=3 {return Err("Terminez le traitement local en cours.".into());}
        let id=SEQ.fetch_add(1,Ordering::Relaxed);
        let dir=root()?.join(id.to_string());
        fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_|"Stockage temporaire indisponible")?;
        let input=dir.join(format!("input.{ext}"));
        let output=dir.join(if kind=="music"{"result.m4a"}else{"result.mp4"});
        if OpenOptions::new().write(true).create_new(true).mode(0o600).open(&input).is_err(){
            let _=fs::remove_dir_all(dir);return Err("Stockage temporaire indisponible".into());
        }
        map.insert(id,Entry{dir,input,output,kind,expected:bytes,written:0,busy:None,disposed:false,result:None});Ok(id)
    }
    pub fn append(id:u64,offset:u64,data:String)->Result<(),String>{
        if data.len()>4*((CHUNK+2)/3) || data.is_empty(){return Err("Bloc invalide".into());}
        let bytes=STANDARD.decode(data).map_err(|_|"Bloc invalide")?;
        let mut map=entries().lock().map_err(|_|"Musique indisponible")?;
        let e=map.get_mut(&id).ok_or("Fichier absent")?;
        if e.busy.is_some() || e.disposed || e.result.is_some() || offset!=e.written || bytes.is_empty() || bytes.len()>CHUNK ||
            e.written.checked_add(bytes.len() as u64).filter(|n|*n<=e.expected).is_none(){return Err("Bloc invalide".into());}
        let mut f=OpenOptions::new().append(true).open(&e.input).map_err(|_|"Écriture locale impossible")?;
        if f.write_all(&bytes).is_err(){e.disposed=true;return Err("Écriture locale impossible".into());}
        e.written+=bytes.len() as u64;Ok(())
    }
    pub fn read(id:u64,offset:u64)->Result<String,String>{
        let map=entries().lock().map_err(|_|"Musique indisponible")?;
        let e=map.get(&id).ok_or("Fichier absent")?;
        let size=e.result.ok_or("Export non terminé")?;
        if e.disposed || e.busy.is_some() || offset>=size{return Err("Bloc invalide".into());}
        let mut f=fs::File::open(&e.output).map_err(|_|"Lecture locale impossible")?;
        f.seek(SeekFrom::Start(offset)).map_err(|_|"Lecture locale impossible")?;
        let mut b=vec![0;(size-offset).min(CHUNK as u64) as usize];
        f.read_exact(&mut b).map_err(|_|"Lecture locale impossible")?;
        Ok(STANDARD.encode(b))
    }
    pub fn dispose(id:u64){
        let mut cancel=None;let mut remove=None;
        if let Ok(mut map)=entries().lock(){
            if let Some(e)=map.get_mut(&id){
                e.disposed=true;cancel=e.busy;
                if e.busy.is_none(){remove=map.remove(&id);}
            }
        }
        if let Some(e)=remove{erase(e);}
        if let Some(job)=cancel{unsafe{chooseme_music_cancel(job)};}
    }
    fn canceled(job:u64)->bool{entries().lock().map(|m|m.values().any(|e|e.busy==Some(job)&&e.disposed)).unwrap_or(true)}
    fn finish(job:u64,primary:u64,status:i32,duration:f64)->Result<LocalResult,String>{
        let mut map=entries().lock().map_err(|_|"Musique indisponible")?;
        let was_canceled=map.values().any(|e|e.busy==Some(job)&&e.disposed);
        let size=if status==0 && !was_canceled && duration.is_finite() && duration>0.02 {
            map.get(&primary).and_then(|e|fs::metadata(&e.output).ok()).filter(|m|m.is_file()&&m.len()>0&&m.len()<=MAX_OUTPUT).map(|m|m.len())
        }else{None};
        let ids:Vec<u64>=map.iter().filter_map(|(k,e)|(e.busy==Some(job)).then_some(*k)).collect();
        for id in ids {
            if size.is_none() || map.get(&id).is_some_and(|e|e.disposed) {
                if let Some(e)=map.remove(&id){erase(e);}
            }else if let Some(e)=map.get_mut(&id){e.busy=None;if id==primary{e.result=size;}}
        }
        size.map(|size|LocalResult{size,duration}).ok_or_else(||if status==1||was_canceled{"Traitement annulé".into()}else{"Export audio/vidéo impossible ou format non pris en charge".into()})
    }
    extern "C" fn completed(job:u64,status:i32,duration:f64){
        // Only an OS callback can send completion; if caller timed out, cleanup then.
        let sender=calls().lock().ok().and_then(|mut c|c.remove(&job));
        if sender.map(|s|s.send((status,duration)).is_err()).unwrap_or(true) {
            let _=finish(job,0,1,0.0);
        }
    }
    pub fn run(id:u64,music_id:Option<u64>,start:f64,length:f64,original:f64,volume:f64)->Result<LocalResult,String>{
        if music_id.is_some() && (!valid_mix(start,length,original,volume)||music_id==Some(id)){return Err("Segment ou volume invalide".into());}
        let job=SEQ.fetch_add(1,Ordering::Relaxed);
        let (source,output,music)={
            let mut map=entries().lock().map_err(|_|"Musique indisponible")?;
            let valid=|e:&Entry,kind:&str|e.kind==kind && e.written==e.expected && e.busy.is_none()&&!e.disposed&&e.result.is_none();
            let e=map.get(&id).filter(|e|valid(e,if music_id.is_some(){"video"}else{"music"})).ok_or("Fichier incomplet")?;
            let source=CString::new(e.input.to_string_lossy().as_bytes()).map_err(|_|"Chemin interne invalide")?;
            let output=CString::new(e.output.to_string_lossy().as_bytes()).map_err(|_|"Chemin interne invalide")?;
            let music=if let Some(mid)=music_id{
                let m=map.get(&mid).filter(|e|valid(e,"music")).ok_or("Musique incomplète")?;
                Some(CString::new(m.input.to_string_lossy().as_bytes()).map_err(|_|"Chemin interne invalide")?)
            }else{None};
            map.get_mut(&id).unwrap().busy=Some(job);
            if let Some(mid)=music_id{map.get_mut(&mid).unwrap().busy=Some(job);}
            (source,output,music)
        };
        let (tx,rx)=mpsc::channel();
        if let Ok(mut c)=calls().lock(){c.insert(job,tx);}else{return finish(job,id,3,0.0);}
        unsafe{
            if let Some(m)=music{chooseme_music_mix(source.as_ptr(),m.as_ptr(),output.as_ptr(),start,length,original,volume,job,completed);}
            else{chooseme_music_extract(source.as_ptr(),output.as_ptr(),job,completed);}
        }
        if canceled(job){unsafe{chooseme_music_cancel(job)};}
        match rx.recv_timeout(Duration::from_secs(180)){
            Ok((status,duration))=>finish(job,id,status,duration),
            Err(_)=>{
                // Mark both entries disposed before cancellation; callback cleans files after export stops.
                if let Ok(mut m)=entries().lock(){for e in m.values_mut(){if e.busy==Some(job){e.disposed=true;}}}
                unsafe{chooseme_music_cancel(job)};
                match rx.recv_timeout(Duration::from_secs(10)){
                    Ok(_)=>finish(job,id,1,0.0),
                    Err(_)=>{drop(rx);Err("Délai de traitement dépassé".into())}
                }
            }
        }
    }
}
fn main_only<R: tauri::Runtime>(webview:&tauri::Webview<R>)->Result<(),String>{if webview.label()=="main"{Ok(())}else{Err("Accès local refusé".into())}}
#[tauri::command]
pub async fn native_music_begin<R:tauri::Runtime>(webview:tauri::Webview<R>,kind:String,bytes:u64,ext:String)->Result<u64,String>{
    main_only(&webview)?;
    #[cfg(target_os="ios")] {tauri::async_runtime::spawn_blocking(move||native::begin(kind,bytes,ext)).await.map_err(|_|"Musique indisponible".to_string())?}
    #[cfg(not(target_os="ios"))] {let _=(kind,bytes,ext);Err("Moteur iOS indisponible".into())}
}
#[tauri::command]
pub async fn native_music_append<R:tauri::Runtime>(webview:tauri::Webview<R>,id:u64,offset:u64,data:String)->Result<(),String>{
    main_only(&webview)?;
    #[cfg(target_os="ios")] {tauri::async_runtime::spawn_blocking(move||native::append(id,offset,data)).await.map_err(|_|"Musique indisponible".to_string())?}
    #[cfg(not(target_os="ios"))] {let _=(id,offset,data);Err("Moteur iOS indisponible".into())}
}
#[tauri::command]
pub async fn native_music_read<R:tauri::Runtime>(webview:tauri::Webview<R>,id:u64,offset:u64)->Result<String,String>{
    main_only(&webview)?;
    #[cfg(target_os="ios")] {tauri::async_runtime::spawn_blocking(move||native::read(id,offset)).await.map_err(|_|"Musique indisponible".to_string())?}
    #[cfg(not(target_os="ios"))] {let _=(id,offset);Err("Moteur iOS indisponible".into())}
}
#[tauri::command]
pub async fn native_music_dispose<R:tauri::Runtime>(webview:tauri::Webview<R>,id:u64)->Result<(),String>{
    main_only(&webview)?;
    #[cfg(target_os="ios")] {tauri::async_runtime::spawn_blocking(move||native::dispose(id)).await.map_err(|_|"Musique indisponible".to_string())?;Ok(())}
    #[cfg(not(target_os="ios"))] {let _=id;Err("Moteur iOS indisponible".into())}
}
#[tauri::command]
pub async fn native_music_run<R:tauri::Runtime>(webview:tauri::Webview<R>,id:u64,music_id:Option<u64>,start:f64,length:f64,original:f64,volume:f64)->Result<LocalResult,String>{
    main_only(&webview)?;
    #[cfg(target_os="ios")] {tauri::async_runtime::spawn_blocking(move||native::run(id,music_id,start,length,original,volume)).await.map_err(|_|"Musique indisponible".to_string())?}
    #[cfg(not(target_os="ios"))] {let _=(id,music_id,start,length,original,volume);Err("Moteur iOS indisponible".into())}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn no_arbitrary_paths_or_extension(){assert!(allowed_ext("music","mp4"));assert!(allowed_ext("video","mov"));for s in ["../../x","https://a","file:///a","webm","MP4"]{assert!(!allowed_ext("video",s));}}
    #[test] fn bounded_finite_mix(){assert!(valid_mix(1.0,2.0,0.0,1.0));for(v,l,a,b) in [(-1.0,2.0,1.0,1.0),(0.0,f64::NAN,1.0,1.0),(0.0,601.0,1.0,1.0),(0.0,1.0,1.01,0.0),(0.0,1.0,0.0,-1.0)]{assert!(!valid_mix(v,l,a,b));}}
}
