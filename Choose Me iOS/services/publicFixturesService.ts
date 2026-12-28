import { doc, getDocFromServer } from 'firebase/firestore';
import { getFirestoreDb } from './firebase';

export const PUBLIC_FIXTURE_LEAGUES = {
  bl1: 'Bundesliga', pl: 'Premier League', ucl: 'Ligue des champions', uel2026: 'Ligue Europa',
} as const;
export type FixtureLeague = keyof typeof PUBLIC_FIXTURE_LEAGUES;
export type FixtureStatus = 'scheduled' | 'finished' | 'unconfirmed';
export type PublicFixture = {
  id: string; league: FixtureLeague; season: number; kickoff: string; home: string; away: string;
  finalScore: [number, number] | null; fetchedAt: string;
};
export type FixturesResult = { fixtures: PublicFixture[]; missing: FixtureLeague[] };
const leagueKeys = Object.keys(PUBLIC_FIXTURE_LEAGUES) as FixtureLeague[];
function validDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v));
}
function validText(v: unknown): v is string {
  return typeof v === 'string' && v.length>0 && v.length<=100 && v.trim()===v && !/[\x00-\x1f<>]/.test(v);
}
const scoreNumber = (n: unknown): n is number => typeof n==='number' && Number.isInteger(n) && n>=0 && n<=99;
export function parseFixtureSnapshot(data: unknown, league: FixtureLeague): PublicFixture[] | null {
  if(!data || typeof data!=='object')return null;
  const d=data as Record<string,unknown>;
  if(d.version!==1||d.source!=='OpenLigaDB'||d.license!=='ODbL-1.0'||d.league!==league
    ||d.leagueName!==PUBLIC_FIXTURE_LEAGUES[league]||!validDate(d.fetchedAt)||typeof d.season!=='number'
    ||!Number.isInteger(d.season)||d.season<2026||d.season>2100||!Array.isArray(d.items)||d.items.length>500||d.items.length===0)return null;
  const season=d.season,fetchedAt=d.fetchedAt,seen=new Set<string>(),fixtures:PublicFixture[]=[];
  for(const row of d.items){
    if(!row||typeof row!=='object')return null;
    const x=row as Record<string,unknown>;
    if(typeof x.id!=='string'||!new RegExp('^ol:'+league+':'+season+':[1-9][0-9]{0,14}$').test(x.id)||seen.has(x.id)
      ||!validDate(x.kickoff)||Date.parse(x.kickoff)<Date.UTC(season,6,1)||Date.parse(x.kickoff)>=Date.UTC(season+1,7,1)
      ||!validText(x.home)||!validText(x.away)||x.home===x.away)return null;
    const s=x.finalScore;
    if(s!==null&&(!Array.isArray(s)||s.length!==2||!s.every(scoreNumber)))return null;
    seen.add(x.id);
    // Do not propagate arbitrary fields, private identifiers, logos, links, or
    // historical financial fields from provider/cache into UI.
    fixtures.push({id:x.id,league,season,kickoff:x.kickoff,home:x.home,away:x.away,finalScore:s===null?null:[s[0] as number,s[1] as number],fetchedAt});
  }
  return fixtures;
}
export function fixtureStatus(f: PublicFixture, now=Date.now()): FixtureStatus {
  if(f.finalScore!==null)return 'finished';
  return Date.parse(f.kickoff)>now?'scheduled':'unconfirmed';
}
export function fixtureIsStale(f: PublicFixture, now=Date.now()): boolean {
  const age=now-Date.parse(f.fetchedAt);
  return age<0||age>12*60*60*1000;
}
export function initials(name:string):string {
  return name.trim().split(/\s+/).slice(0,2).map(x=>Array.from(x)[0]||'').join('').toUpperCase();
}
async function readLeague(league:FixtureLeague): Promise<PublicFixture[]> {
  const snap=await getDocFromServer(doc(getFirestoreDb(),'publicFixtures',league));
  const parsed=snap.exists()?parseFixtureSnapshot(snap.data(),league):null;
  if(!parsed)throw Error('Source non disponible');
  return parsed;
}
export async function loadPublicFixtures():Promise<FixturesResult>{
  const results=await Promise.allSettled(leagueKeys.map(readLeague));
  const fixtures:PublicFixture[]=[],missing:FixtureLeague[]=[];
  results.forEach((r,i)=>r.status==='fulfilled'?fixtures.push(...r.value):missing.push(leagueKeys[i]));
  if(missing.length===leagueKeys.length)throw Error('Le calendrier sportif n’est pas disponible pour le moment.');
  return {fixtures,missing};
}
export async function loadPublicFixture(id:string):Promise<PublicFixture|null>{
 const match=/^ol:(bl1|pl|ucl|uel2026):[0-9]{4}:[1-9][0-9]{0,14}$/.exec(id);
 if(!match)return null;
 const items=await readLeague(match[1] as FixtureLeague);
 return items.find(x=>x.id===id)||null;
}
