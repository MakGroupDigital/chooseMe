import React,{useState} from 'react';
import {getFirebaseAuth} from '../../services/firebase';
import {isIOSCompliance} from '../../services/complianceService';
import {reviewQueue,decideReviewItem,publishReviewItem,deletionQueue,approveDeletionPlan,type ReviewQueueItem,type DeletionQueueItem} from '../../services/moderationQueueService';

export function ComplianceQueues({mode}:{mode:'content'|'deletion'}){
 const [reviews,setReviews]=useState<ReviewQueueItem[]>([]);
 const [deletions,setDeletions]=useState<DeletionQueueItem[]>([]);
 const [loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[limited,setLimited]=useState(false);
 const [hashes,setHashes]=useState<Record<string,string>>({});
 if(!isIOSCompliance())return null;
 const refresh=async()=>{
   const uid=getFirebaseAuth().currentUser?.uid;if(!uid)return;
   setBusy(true);setError('');
   try{if(mode==='content'){const r=await reviewQueue(uid);setReviews(r.items);setLimited(r.limited);}else{const r=await deletionQueue(uid);setDeletions(r.items);setLimited(r.limited);}setLoaded(true);}
   catch{setLoaded(false);setError('La file serveur n’a pas pu être confirmée.');}finally{setBusy(false);}
 };
 const perform=async(fn:(uid:string)=>Promise<unknown>)=>{
   const uid=getFirebaseAuth().currentUser?.uid;if(!uid||busy)return;setBusy(true);setError('');
   try{await fn(uid);await refresh();}catch{setError('Opération refusée ou non confirmée. Aucun succès annoncé.');}finally{setBusy(false);}
 };
 return <section className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-sm">
   <div className="flex items-center justify-between"><h3 className="font-bold">{mode==='content'?'Revue avant publication':'Suppressions vérifiées'}</h3><button disabled={busy} className="mini" onClick={refresh}>{busy?'Chargement…':'Actualiser la file'}</button></div>
   {error&&<p role="alert" className="mt-2 text-red-300">{error}</p>}
   {limited&&<p className="mt-2 text-orange-300">File limitée aux 100 premiers éléments.</p>}
   {!loaded&&<p className="mt-2 text-white/50">Ouvrir la file pour lire l’état serveur.</p>}
   {loaded&&mode==='content'&&reviews.length===0&&<p className="mt-2 text-white/50">Aucun élément retourné.</p>}
   {loaded&&mode==='content'&&reviews.map(r=><article key={r.reviewId} className="mt-3 border-t border-white/10 pt-3">
    <p className="font-bold">{r.title||r.category} · {r.status}</p><p className="whitespace-pre-wrap break-words text-white/70">{r.caption}</p>
    {r.resourceType!=='none'&&r.privatePublicId&&<p className="mt-1 text-xs break-all text-white/50">À examiner dans la médiathèque Cloudinary authentifiée : {r.privatePublicId}</p>}
    {r.status==='pending'&&<div className="mt-2 flex gap-2">
     <button className="mini" disabled={busy} onClick={()=>{if(confirm('Confirmez avoir examiné intégralement le texte et le média concerné dans la médiathèque privée et validé les règles.'))void perform(uid=>decideReviewItem(uid,r.reviewId,'approved'));}}>Approuver après examen</button>
     <button className="mini warn" disabled={busy} onClick={()=>{if(confirm('Refuser cette publication après examen ?'))void perform(uid=>decideReviewItem(uid,r.reviewId,'rejected'));}}>Refuser</button>
    </div>}
    {r.status==='approved'&&<><p className="text-xs text-white/50 mt-1">{r.resourceType==='none'?'Texte approuvé.':'Après passage vérifié de l’asset exact en livraison publique, publier les métadonnées.'}</p><button className="mini" disabled={busy} onClick={()=>{if(confirm('Publier le contenu approuvé ? Le serveur vérifiera les preuves.'))void perform(uid=>publishReviewItem(uid,r.reviewId));}}>Publier</button></>}
   </article>)}
   {loaded&&mode==='deletion'&&deletions.length===0&&<p className="mt-2 text-white/50">Aucune demande vérifiée retournée.</p>}
   {loaded&&mode==='deletion'&&deletions.map(r=><article key={r.requestId} className="mt-3 border-t border-white/10 pt-3">
    <p className="font-bold break-all">{r.requestId} · {r.status}</p>
    <p className="text-xs text-white/60">{r.appleLinked?(r.appleRevocationAcknowledged?'Apple : récépissé confirmé':'Apple : révocation non confirmée'):'Compte sans liaison Apple'}</p>
    {r.status==='ouvert'&&<><input className="field mt-2" value={hashes[r.requestId]||''} onChange={e=>setHashes(h=>({...h,[r.requestId]:e.target.value}))} placeholder="SHA-256 inventaire approuvé" aria-label="Empreinte inventaire approuvé"/><button disabled={busy||!/^[a-f0-9]{64}$/.test(hashes[r.requestId]||'')} className="mini mt-1" onClick={()=>{if(confirm('Approuver ce plan précisément vérifié, sans déclencher de suppression ?'))void perform(uid=>approveDeletionPlan(uid,r.requestId,hashes[r.requestId]));}}>Approuver le plan seulement</button></>}
   </article>)}
   {mode==='deletion'&&<p className="mt-2 text-xs text-white/45">Aucune suppression ni confirmation finale déclenchée depuis cette file. L’opérateur doit suivre le processus audité.</p>}
 </section>;
}
