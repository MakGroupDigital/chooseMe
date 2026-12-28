/** Safe local MediaRecorder primitives. Caller owns stream, timers, UI and
 * cancellation generation. No camera/mic requests, network, uploads or storage. */
type FormatFamily = 'mp4'|'webm'|'mov'|'mkv'|'ogg';
const VIDEO_MP4=['video/mp4','video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1'];
const VIDEO_WEBM=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm;codecs=vp8','video/webm;codecs=vp9','video/webm'];
export const MAX_LOCAL_VIDEO_BYTES=100*1024*1024;

/** iOS browsers/WKWebView all use WebKit even when their brand is Chrome/Edge. */
export function isWebKitVideoRecorder(ua = typeof navigator==='undefined'?'':navigator.userAgent, touchPoints = typeof navigator==='undefined'?0:navigator.maxTouchPoints):boolean {
  const appleMobile=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&Number(touchPoints)>1);
  return /AppleWebKit/i.test(ua)&&(appleMobile||!/(Chromium|Chrome|Edg|OPR|Android)/i.test(ua));
}
function candidateMimes():string[]{
  return isWebKitVideoRecorder()?[...VIDEO_MP4,...VIDEO_WEBM]:[...VIDEO_WEBM,...VIDEO_MP4];
}
function supportedMimes():string[]{
  if(typeof MediaRecorder==='undefined'||typeof MediaRecorder.isTypeSupported!=='function')return [];
  return candidateMimes().filter(mime=>{try{return MediaRecorder.isTypeSupported(mime);}catch{return false;}});
}
export function chooseLocalVideoRecorderMimeType():string|undefined {
  return supportedMimes()[0];
}
function liveVideoTracks(stream:MediaStream):MediaStreamTrack[]{
  return stream.getVideoTracks().filter(t=>t.readyState==='live'&&t.enabled&&!t.muted);
}
/** A stale preview from the previous camera must never authorize a new capture. */
export function assertLocalVideoCaptureReady(stream:MediaStream,preview:HTMLVideoElement):void {
  const tracks=stream?.getVideoTracks?liveVideoTracks(stream):[];
  if(typeof MediaRecorder==='undefined'||!stream?.active||!tracks.length)throw Error("La piste vidéo n’est pas active. Relancez la caméra.");
  if(!preview||preview.readyState<2||!Number.isFinite(preview.videoWidth)||!Number.isFinite(preview.videoHeight)||preview.videoWidth<=0||preview.videoHeight<=0||preview.paused||preview.ended)throw Error("L’aperçu caméra n’est pas encore prêt. Attendez l’image puis réessayez.");
  const src=preview.srcObject;
  if(!src||typeof (src as MediaStream).getVideoTracks!=='function'||!(src as MediaStream).getVideoTracks().some(t=>tracks.some(track=>track.id===t.id)&&t.readyState==='live'&&t.enabled&&!t.muted))throw Error("L’aperçu ne correspond pas à la caméra active. Réessayez.");
}
/** Choose advertised supported format; implementations occasionally advertise
 * a codec but reject construction. Fallback only before recording starts. */
export function constructLocalVideoRecorder(stream:MediaStream,options:Omit<MediaRecorderOptions,'mimeType'>={}):MediaRecorder {
  if(typeof MediaRecorder==='undefined'||!stream?.active||!liveVideoTracks(stream).length)throw Error("L’enregistrement vidéo n’est pas disponible.");
  for(const mimeType of supportedMimes()){
    try{return new MediaRecorder(stream,{...options,mimeType});}catch{/* try next actual candidate */}
  }
  try{return new MediaRecorder(stream,options);}catch{throw Error("Aucun format vidéo n’est disponible sur cet appareil.");}
}
export function startLocalVideoRecorder(recorder:MediaRecorder):void {
  if(recorder.state!=='inactive'||!recorder.stream?.active||!liveVideoTracks(recorder.stream).length)throw Error("Le flux vidéo n’est plus actif.");
  try {
    if(isWebKitVideoRecorder())recorder.start(); // WebKit MP4: no periodic requestData/timeslice.
    else recorder.start(250);
  }catch{throw Error("Impossible de démarrer l’enregistrement vidéo.");}
}
/** stop() emits the final data event. Do not preempt with requestData(), which
 * can split/fail WebKit MP4. Caller awaits its onstop callback. */
export function stopLocalVideoRecorder(recorder:MediaRecorder):void {
  if(recorder.state==='recording'||recorder.state==='paused'){
    try{recorder.stop();}catch{throw Error("Impossible d’arrêter l’enregistrement vidéo.");}
  }
}
/** Use when leaving a route or invalidating an attempt; no partial Blob
 * published. Caller must then release all tracks it owns. */
export function cancelLocalVideoRecorder(recorder:MediaRecorder|null|undefined):void {
  if(!recorder)return;
  recorder.ondataavailable=null;recorder.onstop=null;recorder.onerror=null;
  try{if(recorder.state!=='inactive')recorder.stop();}catch{/* cancelled; caller owns track cleanup */}
}
function family(mime:string|undefined):FormatFamily|undefined{
  switch(mime?.split(';')[0].trim().toLowerCase()){
    case 'video/mp4':case 'video/x-m4v':return 'mp4';
    case 'video/quicktime':return 'mov';
    case 'video/webm':return 'webm';
    case 'video/x-matroska':return 'mkv';
    case 'video/ogg':return 'ogg';
    default:return undefined;
  }
}
/** Use the actual first typed data event, not the MIME that was requested.
 * Reject mismatched container declarations and typed non-video chunks rather
 * than rename downloaded bytes. An empty/opaque chunk may use the recorder's
 * actual video MIME. No originally requested MIME or hard-coded fallback. */
export function makeLocalRecordedBlob(recorder:Pick<MediaRecorder,'mimeType'>,chunks:readonly Blob[]):Blob {
  let size=0,actualMime='',actualFamily:FormatFamily|undefined;
  const recorderFamily=family(recorder.mimeType);
  for(const chunk of chunks){
    if(!(chunk instanceof Blob))throw Error("Une partie de l’enregistrement est invalide.");
    if(!chunk.size)continue;
    size+=chunk.size;
    if(size>MAX_LOCAL_VIDEO_BYTES)throw Error("La vidéo dépasse la limite de 100 Mo.");
    const type=chunk.type?.trim()||'';
    if(!type||type==='application/octet-stream')continue;
    const current=family(type);
    if(!current||actualFamily&&actualFamily!==current)throw Error("Le format de l’enregistrement est incohérent.");
    if(!actualMime){actualMime=type;actualFamily=current;}
  }
  if(!size)throw Error("L’enregistrement vidéo est vide. Recommencez.");
  if(actualFamily&&recorderFamily&&actualFamily!==recorderFamily)throw Error("Le format de l’enregistrement est incohérent.");
  if(!actualMime&&recorderFamily)actualMime=recorder.mimeType;
  if(!actualMime)throw Error("Le format réel de l’enregistrement est inconnu.");
  return new Blob([...chunks],{type:actualMime});
}
/** Additional async validation of actual container bytes. In particular, no
 * WebM/MP4 substitution if the declared MIME contradicts a known file header. */
export async function validateLocalVideoContainer(blob:Blob):Promise<Blob> {
  if(!(blob instanceof Blob)||!blob.size||blob.size>MAX_LOCAL_VIDEO_BYTES)throw Error("L’enregistrement vidéo est vide ou trop volumineux.");
  const declared=family(blob.type);if(!declared)throw Error("Le format réel de l’enregistrement est inconnu.");
  const bytes=new Uint8Array(await blob.slice(0,32).arrayBuffer());
  const tag=(offset:number)=>String.fromCharCode(...bytes.slice(offset,offset+4));
  const iso=bytes.length>=12&&['ftyp','moov','mdat','free','wide','skip','styp'].includes(tag(4));
  const ebml=bytes.length>=4&&bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3;
  const ogg=bytes.length>=4&&tag(0)==='OggS';
  if((declared==='mp4'||declared==='mov')&&!iso||(declared==='webm'||declared==='mkv')&&!ebml||declared==='ogg'&&!ogg)throw Error("La vidéo enregistrée ne correspond pas à son format. Recommencez.");
  return blob;
}


export type ValidatedLocalVideoInfo = {width:number;height:number;duration:number|null};
const verifiedVideos=new WeakMap<Blob,ValidatedLocalVideoInfo>();
export function readValidatedLocalVideoInfo(blob:Blob):ValidatedLocalVideoInfo|undefined {
  return verifiedVideos.get(blob);
}
function waitForMedia(video:HTMLVideoElement,predicate:()=>boolean,timeout:number,signal?:AbortSignal):Promise<boolean>{
  return new Promise((resolve,reject)=>{
    let done=false,timer=0;
    const events=['loadedmetadata','loadeddata','canplay','durationchange','progress','seeked','timeupdate','playing'];
    const cleanup=()=>{done=true;clearTimeout(timer);for(const e of events)video.removeEventListener(e,check);video.removeEventListener('error',fail);signal?.removeEventListener('abort',abort);};
    const finish=(value:boolean)=>{if(!done){cleanup();resolve(value);}};
    const check=()=>{if(!done&&predicate())finish(true);};
    const fail=()=>{if(!done){cleanup();reject(Error("La vidéo enregistrée ne peut pas être décodée sur cet appareil."));}};
    const abort=()=>{if(!done){cleanup();reject(new DOMException('Validation annulée.','AbortError'));}};
    if(signal?.aborted){abort();return;}
    if(video.error){fail();return;}
    for(const e of events)video.addEventListener(e,check);
    video.addEventListener('error',fail);signal?.addEventListener('abort',abort,{once:true});
    timer=window.setTimeout(()=>finish(false),timeout);
    check();
  });
}
function positiveDuration(video:HTMLVideoElement):number|null {
  if(Number.isFinite(video.duration)&&video.duration>0&&video.duration<86400)return video.duration;
  try{if(video.seekable.length){const end=video.seekable.end(video.seekable.length-1);if(Number.isFinite(end)&&end>0&&end<86400)return end;}}catch{/* pending */}
  return null;
}
/** Decode at least the first frame from a fresh Blob-only <video>, not the
 * old live camera element. A genuinely black frame is completely valid; we
 * never classify content based on pixel color. A real frame with currently
 * unbounded WebM duration is probed via an end seek, never a guessed timer. */
export async function inspectLocalRecordedVideo(blob:Blob,signal?:AbortSignal):Promise<ValidatedLocalVideoInfo>{
  if(typeof document==='undefined'||!document.body)throw Error("La validation vidéo est indisponible.");
  if(signal?.aborted)throw new DOMException('Validation annulée.','AbortError');
  const cached=verifiedVideos.get(blob);if(cached)return cached;
  await validateLocalVideoContainer(blob);
  const video=document.createElement('video');video.srcObject=null;video.muted=true;video.playsInline=true;video.preload='auto';
  // WebKit may not progress an offscreen/display:none video. Keep a tiny
  // on-screen probe while it loads, without changing or capturing the UI.
  Object.assign(video.style,{position:'fixed',left:'0',top:'0',width:'2px',height:'2px',opacity:'.001',pointerEvents:'none',zIndex:'-1'});
  const url=URL.createObjectURL(blob);
  document.body.append(video);
  try{
    video.src=url;video.load();
    const metadata=await waitForMedia(video,()=>video.readyState>=1&&video.videoWidth>0&&video.videoHeight>0,6000,signal);
    if(!metadata)throw Error("La vidéo enregistrée n’a pas de piste vidéo lisible.");
    const width=video.videoWidth,height=video.videoHeight;
    const frame=waitForMedia(video,()=>video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0,6500,signal);
    // Muted autoplay is an aid; loadeddata itself attests actual current video
    // frame data, even if the platform declines playback for policy reasons.
    const play=video.play();void play?.catch(()=>{});
    if(!await frame)throw Error("Aucune image vidéo décodable n’a été reçue.");
    if(signal?.aborted)throw new DOMException('Validation annulée.','AbortError');
    // Draw a decoded frame solely to confirm browser can access its pixels,
    // without inspecting brightness, skin tone, or rejecting true black video.
    const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error("Impossible de vérifier l’image vidéo.");
    try{ctx.drawImage(video,0,0,1,1);ctx.getImageData(0,0,1,1);}catch{throw Error("La première image vidéo n’est pas lisible.");}
    video.pause();
    let duration=positiveDuration(video);
    if(duration===null||!Number.isFinite(video.duration)){
      // In recorded WebM Chrome exposes Infinity until a seek to end discovers
      // the actual duration. This is bounded and does not alter the source Blob.
      const finite=waitForMedia(video,()=>Number.isFinite(video.duration)&&video.duration>0&&video.duration<86400,2000,signal);
      try{video.currentTime=1e10;}catch{/* seek unsupported */}
      await finite;
      duration=positiveDuration(video);
    }
    const info={width,height,duration};
    verifiedVideos.set(blob,info);
    return info;
  }finally{
    video.pause();video.srcObject=null;video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);
  }
}
/** Public validation before a preview/transition; never just validates MIME. */
export async function validateLocalRecordedBlob(blob:Blob,signal?:AbortSignal):Promise<Blob>{
  await inspectLocalRecordedVideo(blob,signal);
  return blob;
}
