import { useEffect, useRef, useState, type RefObject } from 'react';
import { prepareOriginalAudioPreview, type OriginalAudioPreview } from '../services/localMusicService';

/** Exact gain preview when decoded original audio is available; never alters upload bytes. */
export function useOriginalAudioMonitor(blob: Blob | null, url:string|null, videoRef:RefObject<HTMLVideoElement|null>, enabled:boolean, volume:number) {
  const helper = useRef<OriginalAudioPreview|null>(null);
  const [status,setStatus] = useState<'off'|'preparing'|'ready'|'unavailable'>('off');
  useEffect(() => {
    const video=videoRef.current;
    if(!enabled||!blob||!url||!video){setStatus('off');return;}
    const controller=new AbortController();setStatus('preparing');
    void prepareOriginalAudioPreview(blob,video,controller.signal).then(prepared=>{
      if(controller.signal.aborted){prepared.dispose();return;}
      helper.current=prepared;setStatus('ready');
    }).catch(()=>{if(!controller.signal.aborted)setStatus('unavailable');});
    return()=>{controller.abort();helper.current?.dispose();helper.current=null;};
  },[blob,url,videoRef,enabled]);
  useEffect(()=>{helper.current?.setVolume(volume);},[volume]);
  return {helper,status};
}
