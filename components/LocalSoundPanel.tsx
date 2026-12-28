import React, { useEffect, useRef } from 'react';
import { AudioLines, Check, ChevronDown, FileVideo, Headphones, Loader2, Music2, Pause, Play, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { LocalSoundController } from '../hooks/useLocalSound';
import '../styles/local-sound.css';

const time = (value: number) => value < 1 ? `${Math.max(0, value).toFixed(1)}s` : `${Math.floor(value/60)}:${Math.floor(value%60).toString().padStart(2,'0')}`;
const VolumeRow: React.FC<{ label: string; value: number; onChange: (value:number)=>void; onMute:()=>void }> = ({label,value,onChange,onMute}) => (
  <div className="cm-sound-volume">
    <div className="cm-sound-volume-head"><label>{label}</label><span>{Math.round(value * 100)}%</span><button type="button" aria-label={`${value === 0 ? 'Activer' : 'Couper'} ${label.toLowerCase()}`} aria-pressed={value === 0} onClick={onMute}>{value === 0 ? <VolumeX size={17}/> : <Volume2 size={17}/>}</button></div>
    <input type="range" min={0} max={1} step={0.01} value={value} aria-label={`Volume ${label.toLowerCase()}`} onChange={e=>onChange(Number(e.target.value))}/>
  </div>
);
const LocalSoundPanel: React.FC<{ sound:LocalSoundController; onClose:()=>void; forPublication?:boolean }> = ({sound,onClose,forPublication=false}) => {
  const audioInput = useRef<HTMLInputElement>(null), videoInput = useRef<HTMLInputElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; closeRef.current?.focus(); return () => previous?.focus(); },[]);
  const close = () => { sound.stopPreview(); onClose(); };
  const pick = (kind:'audio'|'video') => (e:React.ChangeEvent<HTMLInputElement>) => { const file=e.target.files?.[0]; e.target.value=''; if(file)void sound.prepare(file,kind); };
  const clip = sound.clip;
  return <div className="cm-sound-overlay" role="dialog" aria-modal="true" aria-labelledby="cm-sound-title" onKeyDown={e=>{if(e.key==='Escape')close();}}>
    <button type="button" className="cm-sound-backdrop" aria-label="Fermer le panneau son" onClick={close}/>
    <div className="cm-sound-sheet">
      <div className="cm-sound-grab" aria-hidden="true"/>
      <header className="cm-sound-header"><div><span className="cm-sound-kicker"><Music2 size={14}/> Son local</span><h2 id="cm-sound-title">Ajouter un son</h2></div><button ref={closeRef} type="button" className="cm-sound-close" aria-label="Fermer" onClick={close}><X size={21}/></button></header>
      <div className="cm-sound-scroll">
        <div className="cm-sound-sources">
          <button type="button" className="cm-sound-source" onClick={()=>audioInput.current?.click()} disabled={sound.loading}><span className="cm-sound-icon"><Music2 size={23}/></span><span><strong>Importer une musique</strong><small>Fichier audio sur cet appareil</small></span><ChevronDown size={17}/></button>
          <button type="button" className="cm-sound-source" onClick={()=>videoInput.current?.click()} disabled={sound.loading}><span className="cm-sound-icon"><FileVideo size={23}/></span><span><strong>Extraire le son d’une vidéo</strong><small>Choisir une vidéo locale</small></span><ChevronDown size={17}/></button>
          <input ref={audioInput} type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.flac,.ogg,.opus" hidden onChange={pick('audio')}/>
          <input ref={videoInput} type="file" accept="video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv" hidden onChange={pick('video')}/>
        </div>
        <p className="cm-sound-rights">Choisissez uniquement des fichiers dont vous avez le droit d’utiliser le son. Aucun catalogue ni téléchargement externe.</p>
        {sound.loading && <div className="cm-sound-status" role="status"><Loader2 size={17} className="animate-spin"/> Lecture et extraction locales…</div>}
        {sound.error && <div className="cm-sound-error" role="alert">{sound.error}</div>}
        {sound.hasSelection && !clip && !sound.loading && <button type="button" className="cm-sound-remove" onClick={sound.remove}><Trash2 size={16}/> Retirer le fichier non préparé</button>}
        {clip && <>
          <div className="cm-sound-track"><span className="cm-sound-track-icon"><AudioLines size={25}/></span><div><strong>{clip.name}</strong><small>{sound.kind === 'video' ? 'Son extrait' : 'Audio importé'} · {time(clip.duration)}</small></div><button type="button" aria-label={sound.playing?'Arrêter l’extrait':'Écouter l’extrait'} className="cm-sound-play" disabled={sound.loading||sound.volumeMusic===0} onClick={()=>sound.playing?sound.stopPreview():void sound.playSegment(0)}>{sound.playing?<Pause size={21}/>:<Play size={21} fill="currentColor"/>}</button></div>
          <div className="cm-sound-card"><div className="cm-sound-card-title"><strong>Choisir l’extrait</strong><span>{time(sound.length)}</span></div>
            <div className="cm-sound-timeline"><span style={{left:`${sound.start/clip.duration*100}%`,width:`${sound.length/clip.duration*100}%`}}/></div>
            <div className="cm-sound-slider-head"><label>Début</label><span>{time(sound.start)}</span></div><input type="range" aria-label="Début de l’extrait" min={0} max={Math.max(0,clip.duration-Math.min(0.1,clip.duration))} step={0.1} value={sound.start} onChange={e=>sound.setStart(Number(e.target.value))}/>
            <div className="cm-sound-slider-head"><label>Durée</label><span>{time(sound.length)}</span></div><input type="range" aria-label="Durée de l’extrait" min={Math.min(.1,clip.duration-sound.start)} max={clip.duration-sound.start} step={.1} value={sound.length} onChange={e=>sound.setLength(Number(e.target.value))}/>
            <small className="cm-sound-range-caption">{time(sound.start)} → {time(sound.start+sound.length)} sur {time(clip.duration)}. Le son commence au début de la vidéo et joue une seule fois.</small>
          </div>
          <div className="cm-sound-card"><div className="cm-sound-card-title"><strong>Mixage</strong><span>Volumes</span></div><VolumeRow label="Son original" value={sound.volumeOriginal} onChange={sound.setVolumeOriginal} onMute={sound.toggleOriginal}/><VolumeRow label="Musique" value={sound.volumeMusic} onChange={sound.setVolumeMusic} onMute={sound.toggleMusic}/></div>
          {!sound.capability && <p role="status" className="cm-sound-error">Écoute locale possible. Le rendu du mix n’est pas disponible sur cet appareil; retirez le son ou utilisez un appareil compatible avant publication.</p>}
          <button type="button" className="cm-sound-remove" onClick={sound.remove}><Trash2 size={16}/> Retirer le son</button>
        </>}
        {!forPublication && <p className="cm-sound-tip"><Headphones size={17}/> Utilisez des écouteurs pendant la capture pour éviter que le micro reprenne la musique des haut-parleurs.</p>}
      </div>
      <footer className="cm-sound-footer"><button type="button" onClick={close} className="cm-sound-done"><Check size={18}/> Terminer</button></footer>
    </div>
  </div>;
};
export default LocalSoundPanel;
