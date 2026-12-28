import React,{useEffect,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Trophy,RefreshCw,History} from 'lucide-react';
import {FixtureStatus,PublicFixture,FixtureLeague,PUBLIC_FIXTURE_LEAGUES,fixtureStatus,fixtureIsStale,initials,loadPublicFixtures} from '../../services/publicFixturesService';

const labels:Record<FixtureStatus,string>={scheduled:'À venir',finished:'Résultats',unconfirmed:'À confirmer'};
const LiveMatchesPage:React.FC=()=>{
 const navigate=useNavigate();
 const [fixtures,setFixtures]=useState<PublicFixture[]>([]),[missing,setMissing]=useState<FixtureLeague[]>([]);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[tab,setTab]=useState<FixtureStatus>('scheduled');
 const [league,setLeague]=useState<FixtureLeague|'all'>('all');
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{let active=true;setLoading(true);setError('');
   void loadPublicFixtures().then(data=>{if(active){setFixtures(data.fixtures);setMissing(data.missing);}})
    .catch(()=>{if(active){setFixtures([]);setMissing([]);setError('Calendrier indisponible. Aucun résultat non confirmé n’est affiché.');}})
    .finally(()=>{if(active)setLoading(false);});
   return()=>{active=false;};
 },[refresh]);
 const now=Date.now();
 const filtered=fixtures.filter(f=>(league==='all'||f.league===league)&&fixtureStatus(f,now)===tab)
  .sort((a,b)=>tab==='scheduled'?a.kickoff.localeCompare(b.kickoff):b.kickoff.localeCompare(a.kickoff)).slice(0,60);
 return <main className="p-5 pb-24 text-white">
   <header className="flex items-start justify-between gap-3 mb-5">
    <div><h1 className="text-2xl font-bold flex items-center gap-2"><Trophy className="text-[#19DB8A]"/> Matchs & résultats</h1>
     <p className="text-white/55 text-sm mt-2">Calendriers et scores communautaires. Pas de direct garanti.</p></div>
    <button type="button" aria-label="Actualiser le calendrier" disabled={loading} className="min-h-11 min-w-11 rounded-xl bg-white/10 flex items-center justify-center" onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={20}/></button>
   </header>
   <div className="rounded-xl bg-white/5 p-3 text-xs text-white/65 mb-4">
    Source : <span className="font-semibold text-white">OpenLigaDB (www.openligadb.de, ODbL 1.0)</span> · Bundesliga, Premier League, Ligue des champions, Ligue Europa.
    Les autres compétitions ne sont pas couvertes. Les données sont mises en cache ; actualiser cet écran ne sollicite pas le fournisseur.
   </div>
   <button type="button" className="mb-4 flex items-center gap-2 text-sm text-[#19DB8A] min-h-11" onClick={()=>navigate('/my-predictions')}><History size={17}/> Historique de mes pronostics</button>
   <p className="text-xs text-white/60 mb-4">Nouveaux pronostics et retraits indisponibles. Aucun score n'est extrapolé.</p>
   <label className="text-xs text-white/60 block mb-2" htmlFor="fixture-league">Compétition</label>
   <select id="fixture-league" aria-label="Compétition" value={league} onChange={e=>setLeague(e.target.value as FixtureLeague|'all')} className="w-full p-3 rounded-xl bg-[#161616] border border-white/10 mb-4">
    <option value="all">Toutes les ligues couvertes</option>
    {Object.entries(PUBLIC_FIXTURE_LEAGUES).map(([code,name])=><option key={code} value={code}>{name}</option>)}
   </select>
   <nav className="grid grid-cols-3 gap-2 mb-4" aria-label="Filtre des matchs">{(Object.keys(labels) as FixtureStatus[]).map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)} className={'rounded-xl min-h-11 text-xs font-bold '+(tab===t?'bg-[#208050]':'bg-white/5 text-white/60')}>{labels[t]}</button>)}</nav>
   {loading?<p role="status" className="text-white/60 py-8 text-center">Chargement du calendrier…</p>:error?<p role="alert" className="text-orange-300 py-5">{error}</p>:<>
    {missing.length>0&&<p role="status" className="text-orange-300 text-xs mb-4">Sources momentanément indisponibles : {missing.map(x=>PUBLIC_FIXTURE_LEAGUES[x]).join(', ')}.</p>}
    {filtered.length===0?<p className="text-white/60 py-8 text-center">Aucun match dans cette catégorie.</p>:<ul className="space-y-3">{filtered.map(f=><li key={f.id}>
     <button type="button" className="w-full rounded-2xl p-4 bg-[#141414] border border-white/10 text-left" onClick={()=>navigate('/sports-fixture/'+encodeURIComponent(f.id))}>
       <div className="flex justify-between gap-2 text-xs text-white/55"><span>{PUBLIC_FIXTURE_LEAGUES[f.league]}</span><time dateTime={f.kickoff}>{new Date(f.kickoff).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})}</time></div>
       <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 mt-4">
        <div className="flex flex-col items-center text-center text-sm"><span className="rounded-full bg-[#208050]/30 text-[#19DB8A] w-10 h-10 grid place-items-center font-bold">{initials(f.home)}</span><span>{f.home}</span></div>
        <strong>{f.finalScore!==null?f.finalScore.join(' – '):'–'}</strong>
        <div className="flex flex-col items-center text-center text-sm"><span className="rounded-full bg-white/10 w-10 h-10 grid place-items-center font-bold">{initials(f.away)}</span><span>{f.away}</span></div>
       </div>
       <p className={'text-xs mt-3 '+(fixtureIsStale(f,now)?'text-orange-300':'text-white/45')}>{fixtureIsStale(f,now)?'Cache ancien · ':''}Récupéré le {new Date(f.fetchedAt).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})}</p>
     </button></li>)}</ul>}
   </>}
 </main>;
};
export default LiveMatchesPage;
