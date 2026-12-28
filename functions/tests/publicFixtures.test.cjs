const test=require('node:test'),assert=require('node:assert/strict');
const {parseFixture,normalizeSnapshot,refreshPublicFixtures,needsRefresh,MIN_SYNC_MS,IDLE_SYNC_MS,LEAGUES}=require('../publicFixtures.js');
const now=Date.parse('2026-12-28T10:00:00Z');
const fixture=(overrides={})=>({matchID:1,matchDateTimeUTC:'2026-12-28T11:00:00Z',team1:{teamName:'Club A',teamIconUrl:'https://forbidden.invalid/logo'},team2:{teamName:'Club B'},matchIsFinished:false,matchResults:[],extraPrivate:'NOT_ALLOWED',...overrides});
const valid=()=>[fixture()];
test('whitelisted league / namespaced ID / no logo or finance fields',()=>{
 const s=normalizeSnapshot(valid(),'bl1',2026,now);assert(s);assert.equal(s.items[0].id,'ol:bl1:2026:1');
 assert.deepEqual(Object.keys(s.items[0]).sort(),['away','finalScore','home','id','kickoff']);assert(!JSON.stringify(s).includes('forbidden'));assert(!JSON.stringify(s).includes('extraPrivate'));assert.equal(s.license,'ODbL-1.0');
});
test('no automatic 0-0 or fake in-progress result',()=>{assert.equal(parseFixture(fixture({matchResults:[{resultTypeID:2,pointsTeam1:1,pointsTeam2:0}]}),'pl',2026).finalScore,null);});
test('final result only when finished and unique final score',()=>{const a=parseFixture(fixture({matchIsFinished:true,matchResults:[{resultTypeID:1,pointsTeam1:0,pointsTeam2:0},{resultTypeID:2,pointsTeam1:2,pointsTeam2:1}]}),'pl',2026);assert.deepEqual(a.finalScore,[2,1]);});
test('unknown/invalid/conflicting result does not fabricate final',()=>{for(const results of [[],[{resultTypeID:2,pointsTeam1:-1,pointsTeam2:2}],[{resultTypeID:2,pointsTeam1:1,pointsTeam2:1},{resultTypeID:2,pointsTeam1:0,pointsTeam2:0}]])assert.equal(parseFixture(fixture({matchIsFinished:true,matchResults:results}),'pl',2026).finalScore,null);});
test('reject invalid date, timezone, season, missing name, HTML and arbitrary IDs',()=>{for(const overrides of [{matchDateTimeUTC:'2026-12-28T11:00:00'},{matchDateTimeUTC:'no'},{matchDateTimeUTC:'2024-01-01T11:00:00Z'},{team1:{teamName:''}},{team1:{teamName:'<img>'}},{matchID:'1'},{matchID:-1}])assert.equal(parseFixture(fixture(overrides),'pl',2026),null);assert.equal(parseFixture(fixture(),'other',2026),null);});
test('empty malformed duplicate oversized snapshot refused',()=>{for(const rows of [[],{},[fixture(),fixture()],Array(501).fill(fixture())])assert.equal(normalizeSnapshot(rows,'pl',2026,now),null);});
test('fair use idle six hours and match windows 10 minutes',()=>{const idle=normalizeSnapshot(valid(),'bl1',2026,now);assert(!needsRefresh(idle,2026,now+MIN_SYNC_MS));assert(needsRefresh(idle,2026,now+IDLE_SYNC_MS));const recent=normalizeSnapshot([fixture({matchDateTimeUTC:'2026-12-28T10:05:00Z'})],'bl1',2026,now);assert(!needsRefresh(recent,2026,now+MIN_SYNC_MS-1));assert(needsRefresh(recent,2026,now+MIN_SYNC_MS));});
function fakeDb(){const maps=new Map(),calls=[];const db={collection(name){assert(['publicFixtures','publicFixtureLeases'].includes(name));return {doc(id){assert(Object.hasOwn(LEAGUES,id));const key=name+'/'+id;return {key,async set(v){calls.push(['set',key]);maps.set(key,v);}};}};},async runTransaction(fn){return fn({async get(ref){return {exists:maps.has(ref.key),data:()=>maps.get(ref.key)};},set(ref,v){calls.push(['txset',ref.key]);maps.set(ref.key,v);}});}};return {db,maps,calls};}
const response=rows=>({ok:true,text:async()=>JSON.stringify(rows)});
test('only central independent stores touched; 4 provider calls, no re-poll on next job',async()=>{const f=fakeDb(),urls=[];const fetchImpl=async(u,o)=>{urls.push(u);assert.equal(o.redirect,'error');return response(valid());};assert.deepEqual(await refreshPublicFixtures({db:f.db,fetchImpl,now}),{updated:4,skipped:0,failed:0});assert.equal(urls.length,4);assert(urls.every(u=>u.startsWith('https://api.openligadb.de/getmatchdata/')));assert.deepEqual(await refreshPublicFixtures({db:f.db,fetchImpl,now:now+1000}),{updated:0,skipped:4,failed:0});assert.equal(urls.length,4);});
test('upstream failure preserves last good cache and lease defers retry',async()=>{const f=fakeDb();for(const league of Object.keys(LEAGUES))f.maps.set('publicFixtures/'+league,normalizeSnapshot(valid(),league,2026,now-IDLE_SYNC_MS));const before=f.maps.get('publicFixtures/bl1');const result=await refreshPublicFixtures({db:f.db,fetchImpl:async()=>({ok:false}),now});assert.equal(result.failed,4);assert.equal(f.maps.get('publicFixtures/bl1'),before);assert.deepEqual(await refreshPublicFixtures({db:f.db,fetchImpl:async()=>{throw Error('unexpected retry')},now:now+1000}),{updated:0,skipped:4,failed:0});});
test('existing lease stops another concurrent job',async()=>{const f=fakeDb();for(const league of Object.keys(LEAGUES))f.maps.set('publicFixtureLeases/'+league,{until:new Date(now+MIN_SYNC_MS).toISOString()});const r=await refreshPublicFixtures({db:f.db,fetchImpl:async()=>{throw Error('must not call')},now});assert.deepEqual(r,{updated:0,skipped:4,failed:0});});
const {optionalPublicFixturesAfterHistory}=require('../publicFixturesExistingSchedule.js');
test('existing scheduler hook disabled or time budget exceeded: no provider work',async()=>{
 const run=async()=>{throw Error('must not call')};assert.deepEqual(await optionalPublicFixturesAfterHistory({startedAt:now,now:()=>now,enabled:false,run}),{state:'disabled'});
 assert.deepEqual(await optionalPublicFixturesAfterHistory({startedAt:now-260000,now:()=>now,enabled:true,run}),{state:'budget_skipped'});
});
test('existing scheduler keeps original result isolated on exception',async()=>{
 const x=await optionalPublicFixturesAfterHistory({startedAt:now,now:()=>now,enabled:true,run:async()=>{throw Error('synthetic provider error')}});
 assert.deepEqual(x,{state:'failed'});
});
test('existing scheduler hook timeout aborts, never propagates failure',async()=>{
 let observed=false;
 const res=await optionalPublicFixturesAfterHistory({startedAt:now,now:()=>now,enabled:true,maxBudgetMs:20,minBudgetMs:1,run:({signal})=>new Promise(resolve=>signal.addEventListener('abort',()=>{observed=true;resolve({updated:0,skipped:4,failed:0});},{once:true}))});
 assert.deepEqual(res,{state:'timeout'});assert(observed);
});
test('existing scheduler hook keeps public results separate',async()=>{
 const result=await optionalPublicFixturesAfterHistory({startedAt:now,now:()=>now,enabled:true,run:async()=>({updated:4,skipped:0,failed:0})});
 assert.deepEqual(result,{state:'finished',counts:{updated:4,skipped:0,failed:0}});
});
test('aborted refresh makes no calls or writes',async()=>{
 const f=fakeDb(),a=new AbortController();a.abort();const result=await refreshPublicFixtures({db:f.db,now,signal:a.signal,fetchImpl:async()=>{throw Error('must not call')}});
 assert.deepEqual(result,{updated:0,skipped:4,failed:0});assert.equal(f.calls.length,0);
});
