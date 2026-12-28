/** Device-local audio editing. No network, catalogue, upload, or permissions.
 * Only user-selected files and the user's current video draft enter this API.
 */
export interface LocalMusicClip {blob:Blob;name:string;duration:number;previewUrl:string;dispose():void}
export interface MusicMixOptions {start:number;length:number;volumeOriginal:number;volumeMusic:number;signal?:AbortSignal}
type PreviewOptions=Pick<MusicMixOptions,'start'|'length'|'volumeMusic'|'signal'>;
export const MAX_FILE=100*1024*1024, MAX_AUDIO_SECONDS=300, MAX_VIDEO_SECONDS=180;
const supportedMusicMime=/^(audio\/(mpeg|mp3|mp4|aac|x-aac|x-m4a|wav|x-wav|wave|flac|x-flac|ogg|opus|webm|aiff|x-aiff)|video\/(mp4|quicktime|webm|ogg|x-m4v|3gpp|x-matroska))$/i;
const supportedExt=/\.(mp3|m4a|aac|wav|flac|ogg|opus|webm|aif|aiff|mp4|mov|m4v|3gp|mkv)$/i;
export const checkAbort=(signal?:AbortSignal)=>{if(signal?.aborted)throw new DOMException('Montage annulé.','AbortError');};
function bound<T>(operation:Promise<T>,signal?:AbortSignal,timeout=20000,label='traitement audio'):Promise<T>{
 checkAbort(signal);
 return new Promise<T>((resolve,reject)=>{
  const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);};
  const abort=()=>{clean();reject(new DOMException('Montage annulé.','AbortError'));};
  const timer=setTimeout(()=>{clean();reject(new Error('Le '+label+' a dépassé le délai.'));},timeout);
  signal?.addEventListener('abort',abort,{once:true});
  operation.then(v=>{clean();resolve(v);},e=>{clean();reject(e);});
 });
}
export function validFile(file:File){
 if(!(file instanceof File)||!file.size||file.size>MAX_FILE)throw new Error('Sélectionnez un fichier audio ou vidéo de 100 Mo maximum.');
 const mime=file.type.split(';')[0];
 if(!supportedMusicMime.test(mime)&&!((!mime||mime==='application/octet-stream')&&supportedExt.test(file.name)))throw new Error('Format audio ou vidéo non pris en charge.');
}
export function validateMusicSegment(duration:number,options:PreviewOptions){
 const {start,length,volumeMusic}=options;
 if(!Number.isFinite(duration)||duration<=0||duration>MAX_AUDIO_SECONDS+0.02||!Number.isFinite(start)||start<0||!Number.isFinite(length)||length<=0||start+length>duration+0.02||!Number.isFinite(volumeMusic)||volumeMusic<0||volumeMusic>1)throw new Error('Vérifiez la durée, le découpage et le volume.');
}
export function makeClip(blob:Blob,duration:number,name:string):LocalMusicClip{
 if(!blob.size||blob.size>MAX_FILE||!blob.type.startsWith('audio/')||!Number.isFinite(duration)||duration<=0||duration>MAX_AUDIO_SECONDS+0.02)throw new Error('Piste audio illisible ou de plus de cinq minutes.');
 const previewUrl=URL.createObjectURL(blob);let disposed=false;
 return {blob,name,duration,previewUrl,dispose(){if(!disposed){disposed=true;URL.revokeObjectURL(previewUrl);}}};
}
async function decode(blob:Blob,signal?:AbortSignal):Promise<AudioBuffer>{
 checkAbort(signal);if(typeof OfflineAudioContext==='undefined')throw new Error('Décodage audio indisponible sur cet appareil.');
 const ctx=new OfflineAudioContext(2,1,44100);
 const bytes=await bound(blob.arrayBuffer(),signal);
 try{return await bound(ctx.decodeAudioData(bytes),signal);}catch(e){checkAbort(signal);throw new Error('Ce fichier ne contient pas de piste audio décodable sur ce navigateur.');}
}
/** PCM WAV preserves real extracted audio and is decoded by every supported preview engine. */
function wav(buffer:AudioBuffer):Blob{
 if(!buffer.length||buffer.duration>MAX_AUDIO_SECONDS||buffer.numberOfChannels<1||buffer.numberOfChannels>2)throw new Error('Audio trop long ou nombre de canaux non pris en charge.');
 const channels=buffer.numberOfChannels, bytes=buffer.length*channels*2;
 if(bytes+44>MAX_FILE)throw new Error('Audio décodé trop volumineux.');
 const view=new DataView(new ArrayBuffer(44+bytes));
 const tag=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
 tag(0,'RIFF');view.setUint32(4,36+bytes,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,buffer.sampleRate,true);view.setUint32(28,buffer.sampleRate*channels*2,true);view.setUint16(32,channels*2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,bytes,true);
 const data=Array.from({length:channels},(_,i)=>buffer.getChannelData(i));
 for(let i=0;i<buffer.length;i++)for(let c=0;c<channels;c++){const value=Math.max(-1,Math.min(1,data[c][i]));view.setInt16(44+2*(i*channels+c),value<0?value*32768:value*32767,true);}
 return new Blob([view.buffer],{type:'audio/wav'});
}
export async function prepareBrowserMusic(file:File,signal?:AbortSignal):Promise<LocalMusicClip>{
 validFile(file);checkAbort(signal);
 const media=document.createElement(file.type.startsWith('video/')||/\.(mp4|mov|m4v|3gp|mkv)$/i.test(file.name)?'video':'audio');
 const fileUrl=URL.createObjectURL(file);media.preload='metadata';media.src=fileUrl;
 try {
  await readMediaDuration(media,signal);
  if(!Number.isFinite(media.duration)||media.duration<=0||media.duration>MAX_AUDIO_SECONDS)throw new Error('La durée de la piste doit être comprise entre 0 et 5 minutes.');
 }finally{media.removeAttribute('src');media.load();URL.revokeObjectURL(fileUrl);}
 const buffer=await decode(file,signal);checkAbort(signal);return makeClip(wav(buffer),buffer.duration,file.name);
}
/** User gesture only. One selected segment, never automatic restart. */
export async function previewBrowserMusic(clip:LocalMusicClip,opts:PreviewOptions):Promise<()=>void>{
 validateMusicSegment(clip.duration,opts);checkAbort(opts.signal);
 const AudioCtor=window.AudioContext||(window as Window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
 if(!AudioCtor)throw new Error('Réglage du volume local indisponible.');
 const audio=new Audio(),ctx=new AudioCtor();audio.src=clip.previewUrl;audio.preload='auto';
 const source=ctx.createMediaElementSource(audio),gain=ctx.createGain();gain.gain.value=0;source.connect(gain).connect(ctx.destination);
 // HTMLMediaElement.volume does not reliably control sound on iOS Safari.
 // A Web Audio GainNode is authoritative for preview on every platform.
 const end=Math.min(clip.duration,opts.start+opts.length);let stopped=false;let timer:ReturnType<typeof setInterval>|undefined;
 const cleanup=()=>{if(stopped)return;stopped=true;if(timer)clearInterval(timer);audio.pause();audio.removeAttribute('src');audio.load();source.disconnect();gain.disconnect();void ctx.close().catch(()=>{});opts.signal?.removeEventListener('abort',cleanup);document.removeEventListener('visibilitychange',onHidden);};
 const onHidden=()=>{if(document.hidden)cleanup();};
 const checkPosition=()=>{if(audio.currentTime>=end||audio.ended)cleanup();};
 opts.signal?.addEventListener('abort',cleanup,{once:true});document.addEventListener('visibilitychange',onHidden);
 audio.addEventListener('timeupdate',checkPosition);audio.addEventListener('ended',cleanup,{once:true});audio.addEventListener('error',cleanup,{once:true});
 try{
  audio.currentTime=opts.start;
  // Both must be invoked on the selecting gesture, without awaiting first.
  await bound(Promise.all([ctx.resume(),audio.play()]),opts.signal,10000);checkAbort(opts.signal);
  if(stopped||ctx.state!=='running')throw new Error('Aperçu audio interrompu.');
  if(audio.seeking||Math.abs(audio.currentTime-opts.start)>.05){
   const seek=mediaEvent(audio,'seeked',opts.signal,4000);audio.currentTime=opts.start;if(audio.seeking)await seek;else void seek.catch(()=>{});
  }
  if(stopped)throw new Error('Aperçu audio interrompu.');
  gain.gain.value=opts.volumeMusic;timer=setInterval(checkPosition,25);
  return cleanup;
 }catch(e){cleanup();throw e;}
}

type CapturableVideo=HTMLVideoElement&{captureStream?:()=>MediaStream;mozCaptureStream?:()=>MediaStream};
function mimeType(preferMp4=false):string|undefined{
 if(typeof MediaRecorder==='undefined')return;
 const mp4=['video/mp4;codecs=avc1,mp4a.40.2','video/mp4'];
 const webm=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus'];
 return (preferMp4?[...mp4,...webm]:[...webm,...mp4]).find(m=>MediaRecorder.isTypeSupported(m));
}
export function canMixBrowserMusic():boolean{
 if(typeof HTMLVideoElement==='undefined'||typeof AudioContext==='undefined')return false;
 const prototype=HTMLVideoElement.prototype as CapturableVideo;
 return !!(prototype.captureStream||prototype.mozCaptureStream||typeof HTMLCanvasElement.prototype.captureStream==='function')&&!!mimeType();
}
function mediaEvent(target:HTMLMediaElement,event:string,signal?:AbortSignal,timeout=15000):Promise<void>{
 let cleanup=()=>{};
 return bound(new Promise<void>((resolve,reject)=>{
  const success=()=>resolve();const fail=()=>reject(new Error('La vidéo source ne peut pas être lue.'));
  cleanup=()=>{target.removeEventListener(event,success);target.removeEventListener('error',fail);};
  target.addEventListener(event,success,{once:true});target.addEventListener('error',fail,{once:true});
 }),signal,timeout,'chargement média '+event).finally(()=>cleanup());
}
async function readMediaDuration(media:HTMLMediaElement,signal?:AbortSignal):Promise<number>{
 if(media.readyState<1)await mediaEvent(media,'loadedmetadata',signal);
 // MediaRecorder WebM often has an unknown container duration; the demuxer
 // can establish the actual endpoint by seeking once and returning to zero.
 if(!Number.isFinite(media.duration)){
  const seek=mediaEvent(media,'seeked',signal,8000);media.currentTime=1e10;if(media.seeking)await seek;else void seek.catch(()=>{});
  if(media.currentTime>0){const back=mediaEvent(media,'seeked',signal,8000);media.currentTime=0;if(media.seeking)await back;else void back.catch(()=>{});}
 }
 return media.duration;
}
/** Browser real-time re-encode: preserve the complete video track and combine real
 * original audio with the selected segment. No fallback to silent/original output. */
export async function mixBrowserMusic(video:Blob,clip:LocalMusicClip,opts:MusicMixOptions):Promise<Blob>{
 checkAbort(opts.signal);validateMusicSegment(clip.duration,opts);
 if(!Number.isFinite(opts.volumeOriginal)||opts.volumeOriginal<0||opts.volumeOriginal>1||!(video instanceof Blob)||!video.size||video.size>MAX_FILE||!video.type.startsWith('video/'))throw new Error('Vidéo ou volume invalide.');
 if(!canMixBrowserMusic())throw new Error('Montage audio non pris en charge sur ce navigateur.');
 const ctx=new AudioContext();const source=document.createElement('video') as CapturableVideo;
 const url=URL.createObjectURL(video);source.preload='auto';source.playsInline=true;
 // Canvas fallback supplies real decoded sound separately; mute the player
 // so WebKit does not pace video against a second rendered audio track.
 if(!source.captureStream&&!source.mozCaptureStream)source.muted=true;
 source.src=url;
 // Keep the decoder active without exposing original playback in the UI.
 source.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none';document.body.appendChild(source);
 let captured:MediaStream|undefined, recorder:MediaRecorder|undefined, destination:MediaStreamAudioDestinationNode|undefined,canvas:HTMLCanvasElement|undefined;
 let cancelFrame:(()=>void)|undefined,drawnFrames=0,frameError=false;
 let monitor:ReturnType<typeof setInterval>|undefined;let trackSource:AudioBufferSourceNode|undefined,originalBufferSource:AudioBufferSourceNode|undefined;
 let bytes=0;const chunks:Blob[]=[];
 const fail=()=>{if(recorder?.state==='recording')recorder.stop();source.pause();};
 const onHidden=()=>{if(document.hidden)fail();};
 const abort=()=>fail();
 opts.signal?.addEventListener('abort',abort,{once:true});document.addEventListener('visibilitychange',onHidden);
 try{
  // Start both per-element playback permission and AudioContext on the
  // explicit export gesture. Source is connected to no speaker; pause and
  // rewind before decoding/encoding to preserve the first frame and audio.
  const original=ctx.createMediaElementSource(source);
  await bound(Promise.all([ctx.resume(),source.play()]),opts.signal,10000,'démarrage du décodeur');
  source.pause();
  if(source.currentTime>.001){const seek=mediaEvent(source,'seeked',opts.signal,8000);source.currentTime=0;if(source.seeking)await seek;else void seek.catch(()=>{});}
  if(ctx.state!=='running')throw new Error('Le navigateur a bloqué le montage audio.');
  const duration=await readMediaDuration(source,opts.signal);
  if(!Number.isFinite(duration)||duration<=0||duration>MAX_VIDEO_SECONDS||!source.videoWidth||!source.videoHeight)throw new Error('Vidéo illisible ou de plus de trois minutes.');
  const decoded=await decode(clip.blob,opts.signal);
  validateMusicSegment(decoded.duration,opts);
  // WebKit can emit silence from createMediaElementSource for a local video
  // even when its audio track is decodable. Decode the source audio directly
  // into a buffer and schedule it with the video. Do not silently omit audio.
  let originalBuffer:AudioBuffer|undefined;
  if(opts.volumeOriginal>0&&!source.captureStream&&!source.mozCaptureStream){
   try{originalBuffer=await decode(video,opts.signal);}catch(error){
    checkAbort(opts.signal);
    const audioTracks=(source as HTMLVideoElement&{audioTracks?:{length:number}}).audioTracks;
    const knownSilent=audioTracks!==undefined&&audioTracks.length===0;
    if(!knownSilent&&!source.captureStream&&!source.mozCaptureStream)throw new Error('La piste sonore originale ne peut pas être conservée par ce navigateur. Choisissez une vidéo compatible, ou mettez explicitement le volume original à zéro.');
   }
  }
  destination=ctx.createMediaStreamDestination();
  const originalGain=ctx.createGain(),musicGain=ctx.createGain();
  originalGain.gain.value=opts.volumeOriginal;musicGain.gain.value=opts.volumeMusic;
  // Limiter prevents clipping when both independent gains are set high.
  const limiter=ctx.createDynamicsCompressor();limiter.threshold.value=-1;limiter.knee.value=0;limiter.ratio.value=20;limiter.attack.value=.003;limiter.release.value=.05;
  if(originalBuffer){originalBufferSource=ctx.createBufferSource();originalBufferSource.buffer=originalBuffer;originalBufferSource.connect(originalGain);}
  if(!originalBuffer&&(source.captureStream||source.mozCaptureStream))original.connect(originalGain);
  else {const silent=ctx.createGain();silent.gain.value=0;original.connect(silent).connect(limiter);}
  originalGain.connect(limiter);trackSource=ctx.createBufferSource();trackSource.buffer=decoded;trackSource.connect(musicGain).connect(limiter);limiter.connect(destination);
  if(source.readyState<2)await mediaEvent(source,'loadeddata',opts.signal);
  // Safari omits HTMLMediaElement.captureStream. Paint the real source
  // frames into an origin-clean canvas, then capture that actual stream.
  try{captured=(source.captureStream?.()??source.mozCaptureStream?.());}catch{/* Try supported canvas before creating encoder. */}
  if(!captured?.getVideoTracks().length){
   captured?.getTracks().forEach(t=>t.stop());
   if(typeof HTMLCanvasElement.prototype.captureStream!=='function')throw new Error('Ce navigateur ne peut pas conserver la piste vidéo.');
   canvas=document.createElement('canvas');canvas.width=source.videoWidth;canvas.height=source.videoHeight;
   // Keep the canvas in the rendered document while export is foregrounded.
   canvas.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none';document.body.appendChild(canvas);
   const painter=canvas.getContext('2d',{alpha:false});if(!painter)throw new Error('Canvas vidéo indisponible.');
   const draw=()=>{try{painter.drawImage(source,0,0,canvas!.width,canvas!.height);drawnFrames++;}catch{frameError=true;fail();}};
   draw();if(frameError)throw new Error('La première image vidéo ne peut pas être décodée.');
   captured=canvas.captureStream(30);
   let id:number|undefined;
   if(typeof source.requestVideoFrameCallback==='function'){
    const frame=()=>{draw();if(!frameError&&!source.ended)id=source.requestVideoFrameCallback(frame);};
    id=source.requestVideoFrameCallback(frame);cancelFrame=()=>{if(id!==undefined)source.cancelVideoFrameCallback(id);};
   }else{
    const frame=()=>{if(source.readyState>=2)draw();if(!frameError&&!source.ended)id=requestAnimationFrame(frame);};
    id=requestAnimationFrame(frame);cancelFrame=()=>{if(id!==undefined)cancelAnimationFrame(id);};
   }
  }
  const tracks=captured.getVideoTracks();
  if(!tracks.length)throw new Error('Le navigateur ne peut pas conserver la piste vidéo.');
  const stream=new MediaStream([...tracks,...destination.stream.getAudioTracks()]);
  // On WebKit with a decodable MP4 source, a supported WebM encoder can
  // avoid duplicated MP4 timing padding. Older MP4-only browsers stay MP4.
  const mime=mimeType(!!canvas&&!video.type.startsWith('video/mp4'))!;recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:Math.min(14_000_000,Math.max(2_500_000,source.videoWidth*source.videoHeight*5)),audioBitsPerSecond:128000});
  let ended=false,invalid=false;
  const result=new Promise<Blob>((resolve,reject)=>{
   recorder!.ondataavailable=e=>{if(e.data.size){bytes+=e.data.size;if(bytes>MAX_FILE){invalid=true;fail();}else chunks.push(e.data);}};
   recorder!.onerror=()=>{invalid=true;fail();reject(new Error('Échec de l’encodage vidéo.'));};
   recorder!.onstop=()=>{if(invalid||frameError||(canvas&&duration>.25&&drawnFrames<2)||!ended||opts.signal?.aborted||document.hidden||!bytes)reject(new Error('Montage interrompu : aucun fichier incomplet ne sera publié.'));else resolve(new Blob(chunks,{type:recorder!.mimeType||mime}));};
   source.addEventListener('ended',()=>{ended=true;if(recorder?.state==='recording')recorder.stop();},{once:true});
   source.addEventListener('error',()=>{invalid=true;fail();},{once:true});
  });
  // Attach a reject handler immediately; an encoder failure while play is
  // pending must not produce an unhandled promise rejection.
  void result.catch(()=>{});
  // Start the encoder and both audio buffers at the actual playing event,
  // not while the decoder is waiting on MP4 buffering and not after a delayed
  // play() promise. WebKit emits this event when frame playback starts.
  let startError:unknown,startClock=0,startMedia=0,driftTicks=0;
  const started=new Promise<void>((resolve,reject)=>{
   source.addEventListener('playing',()=>{
    try{
     checkAbort(opts.signal);
     const current=source.currentTime;
     if(source.ended||current>.25)throw new Error('Le décodeur vidéo a manqué le début. Réessayez le montage.');
     if(mime.startsWith('video/mp4'))recorder!.start();else recorder!.start(250);
     startClock=ctx.currentTime;startMedia=current;
     if(originalBufferSource&&originalBuffer&&originalBuffer.duration>current)originalBufferSource.start(ctx.currentTime,current,Math.min(originalBuffer.duration-current,duration-current));
     const remaining=Math.min(opts.length-current,duration-current,decoded.duration-opts.start-current);
     if(remaining>0)trackSource!.start(ctx.currentTime,opts.start+current,remaining);
     resolve();
    }catch(error){startError=error;invalid=true;fail();reject(error);}
   },{once:true});
  });
  void started.catch(()=>{});
  await bound(Promise.all([source.play(),started]),opts.signal,8000,'lecture vidéo de montage');
  if(startError)throw startError;
  monitor=setInterval(()=>{
   const drift=Math.abs((ctx.currentTime-startClock)-(source.currentTime-startMedia));
   driftTicks=drift>.35?driftTicks+1:0;
   if(source.paused&&!source.ended||ctx.state!=='running'||opts.signal?.aborted||driftTicks>=2){invalid=true;fail();}
  },250);
  const output=await bound(result,opts.signal,Math.ceil((duration+20)*1000),'encodage vidéo');
  if(monitor){clearInterval(monitor);monitor=undefined;}
  checkAbort(opts.signal);
  // Do not submit a malformed/truncated/desynchronized local result: inspect
  // the actual produced container, not the intended recorder configuration.
  const verify=document.createElement('video'),verifyUrl=URL.createObjectURL(output);
  verify.preload='metadata';verify.src=verifyUrl;
  try{
   const actualDuration=await readMediaDuration(verify,opts.signal);
   const tolerance=Math.min(.35,Math.max(.12,duration*.15));
   if(!Number.isFinite(actualDuration)||Math.abs(actualDuration-duration)>tolerance||verify.videoWidth!==source.videoWidth||verify.videoHeight!==source.videoHeight)throw new Error('Le montage est décalé ou incomplet. La vidéo originale est préservée; aucun fichier ne sera publié.');
  }finally{verify.removeAttribute('src');verify.load();URL.revokeObjectURL(verifyUrl);}
  return output;
 }finally{
  if(monitor)clearInterval(monitor);cancelFrame?.();canvas?.remove();document.removeEventListener('visibilitychange',onHidden);opts.signal?.removeEventListener('abort',abort);
  try{if(recorder?.state==='recording')recorder.stop();}catch{}try{trackSource?.stop();}catch{}try{originalBufferSource?.stop();}catch{}
  captured?.getTracks().forEach(t=>t.stop());destination?.stream.getTracks().forEach(t=>t.stop());
  source.pause();source.removeAttribute('src');source.load();source.remove();URL.revokeObjectURL(url);await ctx.close().catch(()=>{});
 }
}

/** Optional local original-audio monitor, for browsers that ignore element.volume.
 * The caller prepares the selected draft before a user presses Play. The video
 * element is muted while monitoring; real decoded source audio is synchronized
 * by AudioBufferSource + GainNode. No camera/mic permission or fetch is used. */
export interface OriginalAudioPreview {
 hasAudio:boolean;
 play(volume:number):Promise<void>;
 setVolume(volume:number):void;
 pause():void;
 dispose():void;
}
export async function prepareOriginalAudioPreview(blob:Blob,video:HTMLVideoElement,signal?:AbortSignal):Promise<OriginalAudioPreview>{
 checkAbort(signal);
 if(!(blob instanceof Blob)||!blob.size||blob.size>MAX_FILE||!blob.type.startsWith('video/')||video.srcObject||!video.src.startsWith('blob:'))throw new Error('Vidéo locale non valide.');
 if(video.readyState<1)await mediaEvent(video,'loadedmetadata',signal);
 if(Number.isFinite(video.duration)&&video.duration>MAX_VIDEO_SECONDS)throw new Error('Aperçu audio original trop long.');
 let buffer:AudioBuffer|undefined;
 try{buffer=await decode(blob,signal);}catch(error){
  checkAbort(signal);
  const tracks=(video as HTMLVideoElement&{audioTracks?:{length:number}}).audioTracks;
  let knownSilent=tracks!==undefined&&tracks.length===0;
  // Chromium has no audioTracks enumeration. For this local Blob element
  // only, a capture with a confirmed video track and zero audio tracks can
  // establish a genuinely silent clip; never infer silence from decode error.
  if(tracks===undefined&&video.readyState>=2){
   let probe:MediaStream|undefined;
   try{const element=video as CapturableVideo;probe=element.captureStream?.()??element.mozCaptureStream?.();knownSilent=!!probe&&probe.getVideoTracks().length>0&&probe.getAudioTracks().length===0;}
   catch{/* unknown is not silence */}finally{probe?.getTracks().forEach(t=>t.stop());}
  }
  if(!knownSilent)throw new Error('Le volume original sera appliqué lors du montage; la préécoute de cette piste n’est pas disponible.');
 }
 checkAbort(signal);
 if(buffer&&buffer.duration>MAX_VIDEO_SECONDS+.25)throw new Error('Aperçu audio original trop long.');
 const AudioCtor=window.AudioContext||(window as Window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
 if(buffer&&!AudioCtor)throw new Error('Réglage du volume original en aperçu indisponible.');
 const previousMuted=video.muted;
 let ctx:AudioContext|undefined,gain:GainNode|undefined,source:AudioBufferSourceNode|undefined;
 let disposed=false,waiting=false,volume=1,clockStart=0,mediaStart=0,rate=1;
 const stopSource=()=>{if(source){try{source.stop();}catch{}source.disconnect();source=undefined;}};
 const setVolume=(value:number)=>{
  if(!Number.isFinite(value)||value<0||value>1)throw new Error('Volume original invalide.');
  volume=value;if(gain)gain.gain.value=volume;
 };
 const sync=()=>{
  stopSource();if(disposed||waiting||!buffer||!ctx||!gain||ctx.state!=='running'||video.paused||video.seeking||video.ended||document.hidden)return;
  if(video.currentTime<0||video.currentTime>=buffer.duration)return;
  rate=video.playbackRate;if(!Number.isFinite(rate)||rate<=0)return;
  const next=ctx.createBufferSource();next.buffer=buffer;next.playbackRate.value=rate;next.connect(gain);
  clockStart=ctx.currentTime;mediaStart=video.currentTime;next.start(clockStart,mediaStart);source=next;
  next.onended=()=>{if(source===next){next.disconnect();source=undefined;}};
 };
 const onPlaying=()=>{waiting=false;if(!source)sync();};
 const onWaiting=()=>{waiting=true;stopSource();};
 const onSeeked=()=>{waiting=false;sync();};
 const onTime=()=>{if(source&&ctx&&!video.paused&&!video.seeking){const expected=mediaStart+(ctx.currentTime-clockStart)*rate;if(Math.abs(expected-video.currentTime)>.18)sync();}};
 const onHidden=()=>{if(document.hidden){video.pause();stopSource();}};
 const listeners:Record<string,EventListener>={playing:onPlaying,waiting:onWaiting,seeking:stopSource,seeked:onSeeked,ratechange:sync,timeupdate:onTime,pause:stopSource,ended:stopSource,error:stopSource};
 for(const [event,listener] of Object.entries(listeners))video.addEventListener(event,listener);
 document.addEventListener('visibilitychange',onHidden);
 const dispose=()=>{
  if(disposed)return;disposed=true;stopSource();for(const [event,listener] of Object.entries(listeners))video.removeEventListener(event,listener);
  document.removeEventListener('visibilitychange',onHidden);signal?.removeEventListener('abort',dispose);video.pause();video.muted=previousMuted;
  gain?.disconnect();if(ctx)void ctx.close().catch(()=>{});gain=undefined;ctx=undefined;
 };
 signal?.addEventListener('abort',dispose,{once:true});
 return {hasAudio:!!buffer,setVolume,pause(){video.pause();stopSource();},dispose,async play(value){
  checkAbort(signal);if(disposed)throw new Error('Aperçu audio annulé.');setVolume(value);video.muted=true;waiting=false;
  try{
   if(buffer&&!ctx){ctx=new AudioCtor!();gain=ctx.createGain();gain.gain.value=volume;gain.connect(ctx.destination);}
   // User gesture: do not await before invoking both playback operations.
   const tasks=[video.play()];if(ctx)tasks.push(ctx.resume());await bound(Promise.all(tasks),signal,10000,'démarrage aperçu original');
   checkAbort(signal);if(disposed)throw new Error('Aperçu audio annulé.');
   if(ctx&&ctx.state!=='running')throw new Error('Le navigateur a refusé la préécoute du son original.');
   if(!source)sync();
  }catch(error){video.pause();stopSource();video.muted=previousMuted;throw error;}
 }};
}
