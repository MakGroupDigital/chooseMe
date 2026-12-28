'use strict';
// Candidate hook: no export/import in the production scheduler yet.
// Invoke ONLY after legacy collection has completed its own work and logging.
// The historic callback's result is not returned or passed into this function.
const {refreshPublicFixtures}=require('./publicFixtures');
const LEGACY_TIMEOUT_MS=300000;
const RESERVED_MS=30000;
const MAX_BUDGET_MS=65000;
const MIN_BUDGET_MS=20000;
async function optionalPublicFixturesAfterHistory({db,startedAt,enabled=process.env.CHOOSEME_PUBLIC_FIXTURES_ENABLED==='1',now=Date.now,run=refreshPublicFixtures,maxBudgetMs=MAX_BUDGET_MS,minBudgetMs=MIN_BUDGET_MS}){
 if(!enabled)return {state:'disabled'};
 const elapsed=now()-startedAt;
 if(!Number.isFinite(elapsed)||elapsed<0)return {state:'invalid_clock'};
 const budget=Math.min(maxBudgetMs,LEGACY_TIMEOUT_MS-RESERVED_MS-elapsed);
 if(budget<minBudgetMs)return {state:'budget_skipped'};
 const controller=new AbortController();let timer;
 try{
  const isolated=Promise.resolve().then(()=>run({db,now:now(),signal:controller.signal}))
   .then(value=>({state:'finished',counts:{updated:value.updated,skipped:value.skipped,failed:value.failed}}))
   .catch(()=>({state:'failed'}));
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve({state:'timeout'});},budget);});
  return await Promise.race([isolated,timeout]);
 }catch{return {state:'failed'};}finally{clearTimeout(timer);controller.abort();}
}
module.exports={optionalPublicFixturesAfterHistory};
