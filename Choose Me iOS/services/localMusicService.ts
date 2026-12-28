// iOS: explicit local files only. Native AVFoundation receives bounded chunks,
// returns extracted AAC and final MP4 as local blobs. No upload or external music.
import { invoke } from '@tauri-apps/api/core';
import { canMixBrowserMusic,prepareBrowserMusic,previewBrowserMusic,mixBrowserMusic } from './localMusicBrowser';

export interface LocalMusicClip { blob: Blob; name: string; duration: number; previewUrl: string; dispose(): void }
export interface MusicMixOptions { start: number; length: number; volumeOriginal: number; volumeMusic: number; signal?: AbortSignal }
type PreviewOptions = { start: number; length: number; volumeMusic: number; signal?: AbortSignal };
const CHUNK=256*1024, MAX_MUSIC=100*1024*1024, MAX_VIDEO=150*1024*1024, MAX_OUTPUT=200*1024*1024;
const MIME_EXT: Record<string,string> = {'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/aac':'aac','audio/wav':'wav','audio/x-wav':'wav','audio/aiff':'aiff','audio/x-aiff':'aiff','audio/x-caf':'caf','video/mp4':'mp4','video/quicktime':'mov','video/x-m4v':'m4v'};
const active=new WeakMap<LocalMusicClip,{alive:boolean;stops:Set<()=>void>}>();
function err(message:string):Error{return new Error(message)}
function check(signal?:AbortSignal){if(signal?.aborted)throw new DOMException('Traitement annulé','AbortError')}
function extension(blob:Blob,name:string,kind:'music'|'video'):string {
  const mime=blob.type.toLowerCase().split(';')[0];
  if(mime && mime!=='application/octet-stream' && !MIME_EXT[mime] && kind==='video' && !(blob instanceof File))throw err('Format vidéo non pris en charge par AVFoundation.');
  const ext=MIME_EXT[mime] || name.match(/\.([a-zA-Z0-9]{1,5})$/)?.[1]?.toLowerCase();
  const allowed=kind==='video'?['mp4','mov','m4v']:['m4a','mp3','wav','aac','mp4','mov','m4v','caf','aif','aiff'];
  if(!ext||!allowed.includes(ext))throw err('Format non pris en charge sur iOS. Choisissez un fichier audio ou une vidéo MP4/MOV compatible.');
  return ext;
}
function nativeAvailable():boolean { return typeof window!=='undefined'&&Boolean((window as any).__TAURI_INTERNALS__) }
export function canMixLocalMusic():boolean{return nativeAvailable()||canMixBrowserMusic()}
function finiteSegment(clip:LocalMusicClip,start:number,length:number,volume:number){
  if(!active.get(clip)?.alive || !Number.isFinite(start)||!Number.isFinite(length)||!Number.isFinite(volume)||start<0||start>=clip.duration||length<=0.02||length>clip.duration-start+0.05||volume<0||volume>1)throw err('Segment ou volume invalide.');
}
async function disposeNative(id:number){try{await invoke('native_music_dispose',{id})}catch{/* Native job directory is cleaned after cancellation or next app start. */}}
function bytesToBase64(bytes:Uint8Array):string{
  let result='';for(let i=0;i<bytes.length;i+=8192)result+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(result);
}
function base64ToBytes(value:string):Uint8Array<ArrayBuffer>{
  if(typeof value!=='string'||value.length>4*Math.ceil(CHUNK/3))throw err('Réponse locale invalide.');
  const b=atob(value);const bytes=new Uint8Array(b.length);for(let i=0;i<b.length;i++)bytes[i]=b.charCodeAt(i);return bytes;
}
async function stage(blob:Blob,name:string,kind:'music'|'video',signal?:AbortSignal):Promise<number>{
  check(signal);
  if(!nativeAvailable())throw err('Moteur musique iOS indisponible dans ce navigateur.');
  if(blob.size<1 || blob.size>(kind==='music'?MAX_MUSIC:MAX_VIDEO))throw err('Taille du fichier non prise en charge.');
  const ext=extension(blob,name,kind);
  const id=await invoke<number>('native_music_begin',{kind,bytes:blob.size,ext});
  if(!Number.isSafeInteger(id)||id<=0)throw err('Stockage local indisponible.');
  try{
    check(signal);
    for(let offset=0;offset<blob.size;offset+=CHUNK){
      check(signal);
      const chunk=await blob.slice(offset,offset+CHUNK).arrayBuffer();
      check(signal);
      await invoke('native_music_append',{id,offset,data:bytesToBase64(new Uint8Array(chunk))});
    }
    check(signal);return id;
  }catch(e){await disposeNative(id);throw e}
}
async function resultBlob(id:number,size:number,mime:string,signal?:AbortSignal):Promise<Blob>{
  if(!Number.isSafeInteger(size)||size<=0||size>MAX_OUTPUT)throw err('Taille de l’export local invalide.');
  const chunks:ArrayBuffer[]=[];
  for(let offset=0;offset<size;offset+=CHUNK){
    check(signal);
    const bytes=base64ToBytes(await invoke<string>('native_music_read',{id,offset}));
    if(bytes.length!==Math.min(CHUNK,size-offset))throw err('Export local incomplet.');
    chunks.push(bytes.buffer);
  }
  check(signal);return new Blob(chunks,{type:mime});
}
async function run(id:number,musicId:number|null,opts:MusicMixOptions):Promise<{size:number;duration:number}>{
  check(opts.signal);
  const cancel=()=>{void disposeNative(id);if(musicId!==null)void disposeNative(musicId)};
  opts.signal?.addEventListener('abort',cancel,{once:true});
  try {
    const value=await invoke<{size:number;duration:number}>('native_music_run',{id,musicId,start:opts.start,length:opts.length,original:opts.volumeOriginal,volume:opts.volumeMusic});
    check(opts.signal);
    if(!Number.isFinite(value?.duration)||value.duration<=0.02)throw err('Durée de l’export local invalide.');
    return value;
  } finally {opts.signal?.removeEventListener('abort',cancel)}
}
export async function prepareLocalMusic(file:File,signal?:AbortSignal):Promise<LocalMusicClip>{
  if(!nativeAvailable())return prepareBrowserMusic(file,signal);
  if(!(file instanceof File))throw err('Sélectionnez un fichier local.');
  const id=await stage(file,file.name,'music',signal);
  try {
    const result=await run(id,null,{start:0,length:0,volumeOriginal:1,volumeMusic:1,signal});
    if(result.duration>600.25||result.size>64*1024*1024)throw err('Audio trop long ou trop volumineux.');
    const blob=await resultBlob(id,result.size,'audio/mp4',signal);
    const previewUrl=URL.createObjectURL(blob);
    const state={alive:true,stops:new Set<()=>void>()};
    const clip:LocalMusicClip={blob,name:file.name.slice(0,160),duration:result.duration,previewUrl,dispose(){
      if(!state.alive)return;state.alive=false;for(const stop of state.stops)stop();state.stops.clear();URL.revokeObjectURL(previewUrl);
    }};
    active.set(clip,state);return clip;
  } finally {await disposeNative(id)}
}
export async function previewLocalMusic(clip:LocalMusicClip,options:PreviewOptions):Promise<()=>void>{
  if(!nativeAvailable())return previewBrowserMusic(clip,options);
  finiteSegment(clip,options.start,options.length,options.volumeMusic);check(options.signal);
  const state=active.get(clip)!;
  for(const previous of state.stops)previous();
  const AudioCtor=window.AudioContext || (window as any).webkitAudioContext;
  if(!AudioCtor)throw err('Écoute locale avec réglage du volume indisponible.');
  const audio=new Audio(),context:AudioContext=new AudioCtor();
  audio.src=clip.previewUrl;audio.preload='auto';audio.loop=false;
  const source=context.createMediaElementSource(audio),gain=context.createGain();
  gain.gain.value=0;source.connect(gain);gain.connect(context.destination);
  let stopped=false,timer:number|undefined;
  let rejectStopped:((error:Error)=>void)|undefined;
  const stoppedPromise=new Promise<never>((_,reject)=>{rejectStopped=reject});
  // An early disposal before the first race must not cause an unhandled rejection.
  void stoppedPromise.catch(()=>{});
  const duration=Math.min(options.length,clip.duration-options.start);
  const stop=()=>{
    if(stopped)return;stopped=true;
    rejectStopped?.(new DOMException('Écoute annulée','AbortError'));
    if(timer!==undefined)window.clearTimeout(timer);
    audio.pause();audio.removeAttribute('src');audio.load();source.disconnect();gain.disconnect();
    void context.close().catch(()=>{});state.stops.delete(stop);options.signal?.removeEventListener('abort',stop);
  };
  const onTime=()=>{if(audio.currentTime>=options.start+duration)stop()};
  state.stops.add(stop);options.signal?.addEventListener('abort',stop,{once:true});
  audio.addEventListener('timeupdate',onTime);audio.addEventListener('ended',stop,{once:true});audio.addEventListener('error',stop,{once:true});
  try {
    // Resume and play from the explicit gesture before any asynchronous wait.
    // Gain remains 0 until the requested seek is confirmed.
    audio.currentTime=options.start;
    const resumed=context.resume(),played=audio.play();
    await Promise.race([Promise.all([resumed,played]),stoppedPromise,new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(err('Écoute locale non disponible.')),10000)})]);
    if(timer!==undefined)window.clearTimeout(timer);timer=undefined;
    check(options.signal);
    if(stopped||!state.alive||context.state!=='running')throw err('Écoute locale interrompue.');
    if(audio.seeking || Math.abs(audio.currentTime-options.start)>0.05){
      await Promise.race([new Promise<void>(resolve=>{
        audio.addEventListener('seeked',()=>resolve(),{once:true});
        audio.currentTime=options.start;
        if(!audio.seeking)resolve();
      }),stoppedPromise,new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(err('Le segment ne peut pas être lu.')),4000)})]);
      if(timer!==undefined)window.clearTimeout(timer);timer=undefined;
    }
    check(options.signal);
    if(stopped || !state.alive)throw err('Écoute locale interrompue.');
    gain.gain.value=options.volumeMusic;
    timer=window.setTimeout(stop,Math.ceil(duration*1000)+100);
    return stop;
  } catch(e){stop();throw e}
}
export async function mixLocalMusic(video:Blob,clip:LocalMusicClip,options:MusicMixOptions):Promise<Blob>{
  if(!nativeAvailable())return mixBrowserMusic(video,clip,options);
  finiteSegment(clip,options.start,options.length,options.volumeMusic);check(options.signal);
  if(!Number.isFinite(options.volumeOriginal)||options.volumeOriginal<0||options.volumeOriginal>1)throw err('Volume original invalide.');
  const audioId=await stage(clip.blob,'music.m4a','music',options.signal);let videoId:number|undefined;
  try {
    check(options.signal);
    videoId=await stage(video,video instanceof File?video.name:'video.mp4','video',options.signal);
    check(options.signal);
    if(!active.get(clip)?.alive)throw err('Musique locale supprimée.');
    const result=await run(videoId,audioId,options);
    if(result.duration>300.5)throw err('Vidéo exportée trop longue.');
    return await resultBlob(videoId,result.size,'video/mp4',options.signal);
  }finally{await Promise.all([disposeNative(audioId),videoId===undefined?Promise.resolve():disposeNative(videoId)])}
}

export {prepareOriginalAudioPreview} from './localMusicBrowser';
export type {OriginalAudioPreview} from './localMusicBrowser';
