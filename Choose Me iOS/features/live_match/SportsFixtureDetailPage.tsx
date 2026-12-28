import React,{useEffect,useState} from 'react';
import {useNavigate,useParams} from 'react-router-dom';
import {ArrowLeft} from 'lucide-react';
import {PublicFixture,fixtureStatus,fixtureIsStale,initials,loadPublicFixture,PUBLIC_FIXTURE_LEAGUES} from '../../services/publicFixturesService';
const SportsFixtureDetailPage:React.FC=()=>{
 const {id}=useParams<{id:string}>(),navigate=useNavigate();
 const [item,setItem]=useState<PublicFixture|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{let active=true;setItem(null);setLoading(true);setError('');
   void loadPublicFixture(id||'').then(x=>{if(active){setItem(x);if(!x)setError('Match indisponible.');}})
    .catch(()=>{if(active)setError('Source indisponible.');}).finally(()=>{if(active)setLoading(false);});
   return()=>{active=false;};
 },[id]);
 return <main className="text-white p-5 pb-24">
   <button type="button" onClick={()=>navigate('/live-match')} className="min-h-11 flex items-center gap-2 text-[#19DB8A] mb-6"><ArrowLeft size={20}/> Matchs & résultats</button>
   {loading?<p role="status">Chargement…</p>:error||!item?<p role="alert">{error||'Match introuvable'}</p>:<article className="rounded-2xl bg-[#141414] border border-white/10 p-5">
    <h1 className="font-bold text-lg">{PUBLIC_FIXTURE_LEAGUES[item.league]}</h1>
    <p className="text-sm text-white/60 my-2"><time dateTime={item.kickoff}>{new Date(item.kickoff).toLocaleString('fr-FR',{dateStyle:'full',timeStyle:'short'})}</time></p>
    <div className="grid grid-cols-[1fr_auto_1fr] gap-3 items-center my-6">
     <div className="text-center"><span className="mx-auto rounded-full bg-[#208050]/30 text-[#19DB8A] w-14 h-14 grid place-items-center font-bold mb-2">{initials(item.home)}</span>{item.home}</div>
     <strong className="text-xl">{item.finalScore!==null?item.finalScore.join(' – '):'–'}</strong>
     <div className="text-center"><span className="mx-auto rounded-full bg-white/10 w-14 h-14 grid place-items-center font-bold mb-2">{initials(item.away)}</span>{item.away}</div>
    </div>
    <p className="text-center text-sm text-white/70">{fixtureStatus(item)==='finished'?'Résultat final déclaré':fixtureStatus(item)==='scheduled'?'Programmé':'Résultat en attente de confirmation'}</p>
    <p className="text-xs text-white/60 mt-5">OpenLigaDB (www.openligadb.de) · ODbL 1.0 · calendrier communautaire, sans garantie de direct.</p>
    <p className={'text-xs mt-2 '+(fixtureIsStale(item)?'text-orange-300':'text-white/50')}>{fixtureIsStale(item)?'Cache ancien · ':''}Récupéré le {new Date(item.fetchedAt).toLocaleString('fr-FR')}</p>
    <p className="text-xs text-white/60 mt-3">Les nouveaux pronostics sont indisponibles.</p>
   </article>}
 </main>;
};
export default SportsFixtureDetailPage;
