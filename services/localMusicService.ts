/** Platform facade: local file editing only. */
import { Capacitor } from '@capacitor/core';
import { prepareAndroidMusic, mixAndroidMusic, canMixAndroidMusic } from './localMusicNativeAndroid';
import {type LocalMusicClip,type MusicMixOptions,MAX_FILE,checkAbort,validFile,makeClip,validateMusicSegment,prepareBrowserMusic,previewBrowserMusic,mixBrowserMusic,canMixBrowserMusic} from './localMusicBrowser';
export type {LocalMusicClip,MusicMixOptions} from './localMusicBrowser';
export {validateMusicSegment};
const isAndroid=()=>Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='android';
export function canMixLocalMusic():boolean{return (isAndroid()&&canMixAndroidMusic())||canMixBrowserMusic();}
export async function prepareLocalMusic(file:File,signal?:AbortSignal):Promise<LocalMusicClip>{
 validFile(file);checkAbort(signal);
 if(isAndroid()&&canMixAndroidMusic()){
  const result=await prepareAndroidMusic(file,signal);checkAbort(signal);return makeClip(result.blob,result.duration,file.name);
 }
 return prepareBrowserMusic(file,signal);
}
export const previewLocalMusic=previewBrowserMusic;
export async function mixLocalMusic(video:Blob,clip:LocalMusicClip,opts:MusicMixOptions):Promise<Blob>{
 checkAbort(opts.signal);validateMusicSegment(clip.duration,opts);
 if(!Number.isFinite(opts.volumeOriginal)||opts.volumeOriginal<0||opts.volumeOriginal>1)throw new Error('Volume original invalide.');
 if(!(video instanceof Blob)||!video.size||video.size>MAX_FILE||!video.type.startsWith('video/'))throw new Error('Vidéo invalide ou de plus de 100 Mo.');
 // Capacitor recording commonly produces WebM. Native Android currently
 // remuxes supported MP4 video tracks; WebM uses the real browser editor
 // when available, selected up front (never retry after a failed native edit).
 const webm=video.type.split(';')[0]==='video/webm';
 const native=isAndroid()&&canMixAndroidMusic()&&(!webm||!canMixBrowserMusic());
 const result=native?await mixAndroidMusic(video,clip.blob,opts):await mixBrowserMusic(video,clip,opts);
 checkAbort(opts.signal);
 if(!(result instanceof Blob)||!result.size||result.size>MAX_FILE||!result.type.startsWith('video/'))throw new Error('Le montage n’a pas produit une vidéo valide.');
 return result;
}

export {prepareOriginalAudioPreview} from './localMusicBrowser';
export type {OriginalAudioPreview} from './localMusicBrowser';
