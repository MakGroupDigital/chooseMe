/** Android native editor. Only bytes from user-selected Blob/File objects cross
 * the Capacitor bridge. No network, file paths or URI input is accepted. */
import { Capacitor,registerPlugin } from '@capacitor/core';
import type { MusicMixOptions } from './localMusicService';
interface LocalEditor {
  openJob(input:{mode:'prepare'|'mix'}):Promise<{jobId:string}>;
  append(input:{jobId:string;part:'music'|'video';offset:number;data:string}):Promise<{jobId:string;nextOffset:number}>;
  execute(input:{jobId:string;start:number;length:number;volumeOriginal:number;volumeMusic:number}):Promise<{jobId:string;size:number;mimeType:string;duration?:number}>;
  readOutput(input:{jobId:string;offset:number}):Promise<{jobId:string;data:string;nextOffset:number;done:boolean}>;
  cancel(input:{jobId:string}):Promise<void>;
  close(input:{jobId:string}):Promise<void>;
}
const native=registerPlugin<LocalEditor>('ChooseMeLocalMusic');
const CHUNK=192*1024,MUSIC_MAX=100*1024*1024,VIDEO_MAX=100*1024*1024,OUTPUT_MAX=100*1024*1024;
const jobValid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9-]{36}$/i.test(v);
const abort=(signal?:AbortSignal)=>{if(signal?.aborted)throw new DOMException('Montage annulé.','AbortError');};
export function canMixAndroidMusic():boolean{return Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='android'&&Capacitor.isPluginAvailable('ChooseMeLocalMusic');}
function encode(bytes:Uint8Array){
  let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
function decode(value:string):ArrayBuffer{
  if(typeof value!=='string'||value.length>Math.ceil(CHUNK/3)*4||!/^[A-Za-z0-9+/=]*$/.test(value))throw Error('Résultat média invalide.');
  const raw=atob(value),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  if(out.length>CHUNK)throw Error('Résultat média invalide.');
  return out.buffer;
}
function nativeMessage(error:unknown):Error {
  if(error instanceof DOMException&&error.name==='AbortError')return error;
  const message=String((error as {message?:string})?.message??error);
  if(message.includes('VIDEO_CODEC_REQUIRES_TRANSCODE')||message.includes('VIDEO_TRANSCODE_FAILED')||message.includes('VIDEO_TRANSCODE_LIMIT'))return Error('Le codec de cette vidéo n’a pas pu être converti en MP4 sur cet appareil. Essayez un fichier MP4 H.264/H.265. Aucun montage n’a été enregistré.');
  if(message.includes('AUDIO_TRACK_MISSING')||message.includes('AUDIO_EMPTY'))return Error('Ce fichier ne contient aucune piste audio décodable.');
  if(message.includes('DISK_SPACE'))return Error('Espace local insuffisant pour le montage.');
  if(message.includes('DURATION_LIMIT')||message.includes('TRIM_RANGE'))return Error('La durée ou le découpage de la piste n’est pas pris en charge.');
  if(message.includes('EDIT_BUSY'))return Error('Un montage audio local est déjà en cours.');
  if(message.includes('CANCELLED'))return new DOMException('Montage annulé.','AbortError');
  return Error('Le moteur Android n’a pas confirmé le montage audio. Le fichier vidéo original reste intact.');
}
async function run(mode:'prepare'|'mix',music:Blob,video?:Blob,opts?:MusicMixOptions,signal?:AbortSignal):Promise<{blob:Blob;duration?:number}>{
  abort(signal);
  if(!canMixAndroidMusic())throw Error('Le moteur audio Android natif n’est pas installé.');
  if(!music.size||music.size>MUSIC_MAX||video&&(!video.size||video.size>VIDEO_MAX))throw Error('Fichier média trop volumineux.');
  let jobId:string|undefined;
  const stop=()=>{if(jobId)void native.cancel({jobId}).catch(()=>{});};
  signal?.addEventListener('abort',stop,{once:true});
  try{
    const opened=await native.openJob({mode});if(!jobValid(opened.jobId))throw Error('Montage local invalide.');
    jobId=opened.jobId;abort(signal);
    const write=async(blob:Blob,part:'video'|'music')=>{
      for(let offset=0;offset<blob.size;){
        abort(signal);const bytes=new Uint8Array(await blob.slice(offset,offset+CHUNK).arrayBuffer());abort(signal);
        const written=await native.append({jobId:jobId!,part,offset,data:encode(bytes)});
        if(written.jobId!==jobId||written.nextOffset!==offset+bytes.length)throw Error('Transfert local incomplet.');
        offset=written.nextOffset;
      }
    };
    await write(music,'music');if(video)await write(video,'video');
    const result=await native.execute({jobId,start:opts?.start??0,length:opts?.length??0,volumeOriginal:opts?.volumeOriginal??1,volumeMusic:opts?.volumeMusic??1});
    abort(signal);
    const expected=mode==='prepare'?'audio/wav':'video/mp4';
    if(result.jobId!==jobId||result.mimeType!==expected||!Number.isSafeInteger(result.size)||result.size<=44||result.size>OUTPUT_MAX)throw Error('Résultat média non confirmé.');
    const chunks:ArrayBuffer[]=[];let offset=0;
    while(offset<result.size){
      abort(signal);const part=await native.readOutput({jobId,offset});const bytes=decode(part.data);
      if(part.jobId!==jobId||!bytes.byteLength||part.nextOffset!==offset+bytes.byteLength||part.nextOffset>result.size||part.done!==(part.nextOffset===result.size))throw Error('Résultat média incomplet.');
      chunks.push(bytes);offset=part.nextOffset;
    }
    abort(signal);
    return {blob:new Blob(chunks,{type:expected}),duration:result.duration};
  }catch(error){abort(signal);throw nativeMessage(error);}
  finally{signal?.removeEventListener('abort',stop);if(jobId)await native.close({jobId}).catch(()=>{});}
}
export async function prepareAndroidMusic(file:File,signal?:AbortSignal):Promise<{blob:Blob;duration:number}>{
  if(!(file instanceof File))throw Error('Choisissez un fichier audio ou vidéo local.');
  const x=await run('prepare',file,undefined,undefined,signal);
  if(!Number.isFinite(x.duration)||x.duration!<=0||x.duration!>300)throw Error('Durée de piste non confirmée.');
  return {blob:x.blob,duration:x.duration!};
}
export async function mixAndroidMusic(video:Blob,music:Blob,opts:MusicMixOptions):Promise<Blob>{
  if(!(video instanceof Blob)||!(music instanceof Blob)||!Number.isFinite(opts.start)||opts.start<0||!Number.isFinite(opts.length)||opts.length<=0||opts.start+opts.length>300.02||![opts.volumeOriginal,opts.volumeMusic].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error('Découpage ou volume invalide.');
  return (await run('mix',music,video,opts,opts.signal)).blob;
}
