// Server-only candidate, no deployed route. A trusted caller obtains bearer from
// Authorization header and never takes actor/receipt fields from request body.
import {createHash} from 'node:crypto';
const VERSION='account-deletion-consent-v1';
const uidPattern=/^[A-Za-z0-9_-]{1,128}$/;
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function verifyFreshActor(auth,bearer,now){
  const verified=await auth.verifyIdToken(bearer,true);
  if(!uidPattern.test(verified?.uid)||!Number.isSafeInteger(verified.auth_time)||verified.auth_time>now+60||now-verified.auth_time>900)throw Error('RECENT_AUTH_REQUIRED');
  const user=await auth.getUser(verified.uid);
  if(user.disabled||!user.emailVerified||!user.email)throw Error('VERIFIED_CONTACT_REQUIRED');
  return {uid:verified.uid,authTime:verified.auth_time,provider:verified.firebase?.sign_in_provider||'unknown',email:user.email,appleLinked:user.providerData.some(p=>p.providerId==='apple.com')};
}
export async function submitVerifiedDeletion({db,auth,bearer,consent,serverTimestamp,now=Math.floor(Date.now()/1000)}){
  if(consent!==VERSION)throw Error('EXPLICIT_CONSENT_REQUIRED');
  const actor=await verifyFreshActor(auth,bearer,now);
  const requestId='account-deletion-'+actor.uid;
  const ticket=db.doc('supportTickets/'+requestId), receipt=db.doc('_accountDeletionConsent/'+requestId);
  return db.runTransaction(async tx=>{
    const [t,r]=await Promise.all([tx.get(ticket),tx.get(receipt)]);
    if(t.exists&&(t.data().userId!==actor.uid||t.data().source!=='account-deletion'))throw Error('REQUEST_CONFLICT');
    if(r.exists){
      if(r.data().uid!==actor.uid||r.data().consentVersion!==VERSION||t.data()?.status==='deleted')throw Error('REQUEST_CONFLICT');
      return {requestId,status:t.data()?.status||'attention'};
    }
    if(t.exists&&t.data()?.status!=='ouvert')throw Error('OPERATOR_REVIEW_REQUIRED');
    if(!t.exists)tx.create(ticket,{userId:actor.uid,title:'Demande de suppression de compte',subject:'Demande de suppression de compte',message:'Suppression explicitement demandée.',priority:'normal',source:'account-deletion',status:'ouvert',createdAt:serverTimestamp()});
    // Private collection denied to clients. No bearer, password or provider tokens.
    tx.create(receipt,{uid:actor.uid,requestId,consentVersion:VERSION,authTime:actor.authTime,provider:actor.provider,verifiedContact:actor.email,appleLinked:actor.appleLinked,createdAt:serverTimestamp()});
    return {requestId,status:'ouvert'};
  });
}
export async function approveVerifiedPlan({db,auth,bearer,requestId,planHash,serverTimestamp,now=Math.floor(Date.now()/1000)}){
  if(!/^account-deletion-[A-Za-z0-9_-]{1,128}$/.test(requestId)||!/^[a-f0-9]{64}$/.test(planHash))throw Error('PLAN_INVALID');
  const actor=await verifyFreshActor(auth,bearer,now),uid=requestId.slice('account-deletion-'.length);
  if(actor.uid===uid)throw Error('SEPARATE_APPROVER_REQUIRED');
  return db.runTransaction(async tx=>{
    const approval=db.doc('_accountDeletionApprovals/'+requestId);
    const [role,ticket,consent,plan,existing]=await Promise.all([tx.get(db.doc('users/'+actor.uid)),tx.get(db.doc('supportTickets/'+requestId)),tx.get(db.doc('_accountDeletionConsent/'+requestId)),tx.get(db.doc('_accountDeletionInventories/'+requestId)),tx.get(approval)]);
    const r=role.data()||{},t=ticket.data()||{},c=consent.data()||{},p=plan.data()||{};
    if(!(r.role==='admin'||r.isAdmin===true||r.type==='admin')||!ticket.exists||t.userId!==uid||t.source!=='account-deletion'||t.status!=='ouvert'||c.uid!==uid||c.consentVersion!==VERSION||p.uid!==uid||p.hash!==planHash||p.complete!==true||p.blockers?.length!==0||existing.exists)throw Error('APPROVAL_REFUSED');
    tx.create(approval,{uid,requestId,approverId:actor.uid,approvedPlanHash:planHash,consentReceiptId:requestId,reauthReceiptId:requestId,identityReceiptId:requestId,explicitConsentVerified:true,identityVerified:true,approvedAt:serverTimestamp()});
    return {requestId,approvedPlanHash:planHash};
  });
}
