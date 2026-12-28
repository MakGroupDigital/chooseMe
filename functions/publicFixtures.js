'use strict';
// Independent sports projection: never import or access the historical matches,
// pronostics, wallet, transactions, or settlement modules.
const LEAGUES=Object.freeze({bl1:'Bundesliga',pl:'Premier League',ucl:'Ligue des champions',uel2026:'Ligue Europa'});
const COLLECTION='publicFixtures';
const SOURCE='OpenLigaDB', LICENSE='ODbL-1.0';
const SOURCE_URL='https://www.openligadb.de/';
const LICENSE_URL='https://www.openligadb.de/en/license';
const MIN_SYNC_MS=10*60*1000, IDLE_SYNC_MS=6*60*60*1000;
const MATCH_WINDOW_MS=3*60*60*1000;
const MAX_ITEMS=500;
const USER_AGENT='ChooseMe/1.0.1 (+https://www.choosemesport.com; contact@choosemesport.com)';
const seasonOf=now=>{const d=new Date(now);return d.getUTCMonth()>=6?d.getUTCFullYear():d.getUTCFullYear()-1;};
function finiteInt(x){return Number.isInteger(x)&&x>=0&&x<=99;}
function boundedName(x){if(typeof x!=='string')return '';const s=x.trim();return s.length>0&&s.length<=100&&!/[\x00-\x1f<>]/.test(s)?s:'';}
function parseFixture(raw,league,season){
 if(!Object.hasOwn(LEAGUES,league)||!Number.isInteger(season)||season<2026||season>2100)return null;
 if(!Number.isSafeInteger(raw?.matchID)||raw.matchID<=0)return null;
 // Provider UTC field only, never infer time zone/date from an unzoned value.
 const v=raw.matchDateTimeUTC;
 if(typeof v!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?Z$/.test(v))return null;
 const t=Date.parse(v);if(!Number.isFinite(t)||t<Date.UTC(season,6,1)||t>=Date.UTC(season+1,7,1))return null;
 const home=boundedName(raw.team1?.teamName),away=boundedName(raw.team2?.teamName);
 if(!home||!away||home===away)return null;
 const final=raw.matchIsFinished===true&&Array.isArray(raw.matchResults)
  ?raw.matchResults.filter(x=>x?.resultTypeID===2&&finiteInt(x.pointsTeam1)&&finiteInt(x.pointsTeam2)): [];
 // No fabricated score or live status. Conflicting final results remain unknown.
 const score=final.length===1?[final[0].pointsTeam1,final[0].pointsTeam2]:null;
 return {id:`ol:${league}:${season}:${raw.matchID}`,kickoff:new Date(t).toISOString(),home,away,finalScore:score};
}
function normalizeSnapshot(rows,league,season,now){
 if(!Array.isArray(rows)||rows.length===0||rows.length>MAX_ITEMS)return null;
 const items=[],seen=new Set();
 for(const row of rows){const x=parseFixture(row,league,season);if(!x||seen.has(x.id))return null;seen.add(x.id);items.push(x);}
 items.sort((a,b)=>a.kickoff.localeCompare(b.kickoff)||a.id.localeCompare(b.id));
 // Public redistributable derived dataset is explicitly under ODbL; images and
 // trademarks are not granted by the provider and are intentionally omitted.
 return {version:1,source:SOURCE,license:LICENSE,sourceUrl:SOURCE_URL,licenseUrl:LICENSE_URL,league,leagueName:LEAGUES[league],season,fetchedAt:new Date(now).toISOString(),items};
}
function needsRefresh(old,season,now){
 if(!old||old.season!==season||old.source!==SOURCE||!Array.isArray(old.items))return true;
 const age=now-Date.parse(old.fetchedAt||'');if(!Number.isFinite(age)||age<0)return true;
 const matchNear=old.items.some(x=>{const t=Date.parse(x?.kickoff);return x?.finalScore===null&&Number.isFinite(t)&&t<=now+30*60000&&t>=now-MATCH_WINDOW_MS;});
 return age>=(matchNear?MIN_SYNC_MS:IDLE_SYNC_MS);
}
async function fetchLeague(league,season,fetchImpl=fetch,signal){
 if(!Object.hasOwn(LEAGUES,league))throw Error('unsupported league');
 const url=`https://api.openligadb.de/getmatchdata/${league}/${season}`;
 const r=await fetchImpl(url,{headers:{'User-Agent':USER_AGENT,Accept:'application/json'},redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('provider unavailable');
 const text=await r.text();if(text.length>2_000_000)throw Error('response too large');
 return JSON.parse(text);
}
// acquire per-league persistent lease transaction to serialize scheduled/manual
// invocations. Private lease metadata lives in an independent collection.
async function refreshPublicFixtures({db,fetchImpl=fetch,now=Date.now(),signal}){
 const season=seasonOf(now),result={updated:0,skipped:0,failed:0};
 for(const league of Object.keys(LEAGUES)){
  if(signal?.aborted){result.skipped++;continue;}
  const target=db.collection(COLLECTION).doc(league),lease=db.collection('publicFixtureLeases').doc(league);
  try{
   const acquired=await db.runTransaction(async tx=>{
    const old=await tx.get(target);
    if(signal?.aborted||!needsRefresh(old.exists?old.data():null,season,now))return false;
    const held=await tx.get(lease);
    if(signal?.aborted)return false;
    const until=held.exists?Date.parse(held.data()?.until||''):0;
    if(Number.isFinite(until)&&until>now)return false;
    // Ten-minute reservation also bounds retries on upstream failure, never
    // a tight loop. Server timestamps are ISO UTC, not device input.
    tx.set(lease,{until:new Date(now+MIN_SYNC_MS).toISOString()});
    return true;
   });
   if(!acquired){result.skipped++;continue;}
   if(signal?.aborted){result.skipped++;continue;}
   const rows=await fetchLeague(league,season,fetchImpl,signal);
   const snap=normalizeSnapshot(rows,league,season,now);
   if(!snap)throw Error('invalid provider snapshot');
   // Full-document replacement prevents stale IDs and guarantees only public
   // allowlisted fields are written. A provider failure leaves last GOOD data.
   if(signal?.aborted){result.skipped++;continue;}
   await target.set(snap);
   result.updated++;
  }catch{result.failed++;}
 }
 return result;
}
module.exports={LEAGUES,COLLECTION,SOURCE,LICENSE,MIN_SYNC_MS,IDLE_SYNC_MS,parseFixture,normalizeSnapshot,needsRefresh,fetchLeague,refreshPublicFixtures,seasonOf};
