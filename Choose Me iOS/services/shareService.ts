import { invoke } from '@tauri-apps/api/core';
import { publicShareUrl, PUBLIC_APP_ORIGIN } from './mediaAuth';
import type { PerformanceVideo } from './performanceService';
import { isTauriMobile } from '../utils/iosDevice';

export function reportagePublicShareUrl(id: string): string {
  if (!id || id.length > 512) throw new Error('Reportage introuvable');
  return `${PUBLIC_APP_ORIGIN}/#/explorer/reportage/${encodeURIComponent(id)}`;
}

function isPublicChooseMeLink(value: string) {
  try {
    const url = new URL(value);
    return url.origin === PUBLIC_APP_ORIGIN && url.pathname === '/' && !url.username && !url.password &&
      !url.search && /^#\/(?:video|athlete|explorer\/reportage)\/[A-Za-z0-9._~%\-]+$/.test(url.hash);
  } catch { return false; }
}

function showManualCopy(value: string): Promise<boolean> {
  return new Promise(resolve => {
    const modal=document.createElement('div'), box=document.createElement('div');
    modal.className='fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    box.className='bg-[#0a0a0a] rounded-3xl border border-white/10 p-6 max-w-sm w-full text-white';
    const title=document.createElement('h3');
    title.className='font-bold text-lg mb-3'; title.textContent='Partager le lien';
    const area=document.createElement('textarea');
    area.className='w-full bg-black/50 border border-white/20 rounded-xl p-3 mb-4 text-sm';
    area.rows=4; area.readOnly=true; area.value=value;
    const hint=document.createElement('p');
    hint.className='text-white/70 text-xs mb-4'; hint.textContent='Appuyez longuement pour sélectionner et copier le lien.';
    const close=document.createElement('button'), copy=document.createElement('button');
    close.type=copy.type='button'; close.className='w-full py-2 rounded-xl bg-white/10 mt-2'; close.textContent='Fermer';
    copy.className='w-full py-2 rounded-xl bg-[#19DB8A] text-black font-bold'; copy.textContent='Copier';
    const finish=(copied:boolean)=>{modal.remove();resolve(copied)};
    copy.addEventListener('click',async()=>{
      try { if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);finish(true);return;} }
      catch {/* native select fallback */}
      area.focus();area.select();area.setSelectionRange(0,area.value.length);
      try { if(document.execCommand('copy')) { finish(true);return; } } catch {/* manual selection remains visible */}
      hint.textContent='Lien sélectionné. Choisissez Copier dans le menu iPhone.';
    });
    close.addEventListener('click',()=>finish(false));
    modal.addEventListener('click',event=>{if(event.target===modal)finish(false)});
    box.append(title,area,hint,copy,close);modal.append(box);document.body.append(modal);
  });
}

/** Only count a confirmed share or copy; a cancelled native sheet is not a share. */
export async function sharePublicLink(title:string,text:string,url:string):Promise<boolean> {
  if(!isPublicChooseMeLink(url)) return false;
  if(isTauriMobile()) {
    try { return await invoke<boolean>('share_public_url',{url,text:`${title}\n\n${text}`.slice(0,1000)}); }
    catch {/* Use WKWebView share, clipboard, then manual copy. */}
  }
  if(navigator.share) {
    try {await navigator.share({title,text,url});return true;}
    catch(error){if((error as Error)?.name==='AbortError')return false;}
  }
  const copyText=`${text}\n${url}`;
  try {
    if(navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(copyText);
      alert('Lien copié dans le presse-papiers !');
      return true;
    }
  } catch {/* manual copy below */}
  return showManualCopy(copyText);
}
export async function sharePerformanceVideo(video:PerformanceVideo,userName:string,_userId:string):Promise<void>{
  if(!video.id)throw new Error('Vidéo introuvable');
  await sharePublicLink(`${userName} - Performance ChooseMe`,`${video.caption || ''}\n\n#ChooseMe #Talent #Sport`,
    publicShareUrl(`/video/${encodeURIComponent(video.docPath || video.id)}`));
}
export async function shareProfile(userName:string,userId:string,userType:string,stats?:{matchesPlayed?:number;goals?:number;assists?:number}):Promise<void>{
  const details=stats?.matchesPlayed?`\n${stats.matchesPlayed} matchs | ${stats.goals||0} buts | ${stats.assists||0} passes`:'';
  await sharePublicLink(`${userName} - ChooseMe`,`Découvrez le profil de ${userName} sur ChooseMe !${details}\n#ChooseMe #${userType} #Talent`,publicShareUrl(`/athlete/${encodeURIComponent(userId)}`));
}
export async function shareVideoPost(videoId:string,userName:string,caption:string,_videoUrl:string,_thumbnailUrl:string,hashtags:string[]):Promise<boolean>{
  let url:string;
  try{url=publicShareUrl(`/video/${encodeURIComponent(videoId)}`);}catch{return false;}
  const tags=hashtags.length?'\n\n'+hashtags.map(tag=>`#${tag}`).join(' '):'';
  return sharePublicLink(`Performance de ${userName} - Choose Me`,`Découvrez la performance de @${userName} sur Choose Me!\n\n${caption}${tags}`,url);
}
