// Single isolated HTTPS function. No public mutation without Firebase ID token;
// protected records use existing Firestore catch-all deny. No erasure executor
// exists in this function, and existing user-facing web/Android routes stay intact.
import {submitVerifiedDeletion,approveVerifiedPlan,verifyFreshActor} from './intake.mjs';
import {revokeAppleCredential} from './apple-revocation.mjs';
import {stagePublication,decidePublication,publishApproved,excludeReviewedPublication} from './publication-review.mjs';
const segment=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
function fail(code){throw Error(code);}
async function actor(auth,bearer){const jwt=await auth.verifyIdToken(bearer,true);if(!segment(jwt.uid))fail('AUTH_REQUIRED');const user=await auth.getUser(jwt.uid);if(user.disabled)fail('AUTH_REQUIRED');return jwt.uid;}
async function adminActor(db,auth,bearer){
  const uid=await actor(auth,bearer),p=(await db.doc('users/'+uid).get()).data()||{};
  if(!(p.role==='admin'||p.type==='admin'||p.isAdmin===true))fail('ADMIN_REQUIRED');
  return uid;
}
export function makeHandler({db,auth,serverTimestamp,enabled=()=>false,appleEnabled=()=>false,appleConfig=()=>null,appleTransport,mediaAdapter,allowEmulatorTokens=false}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='POST')return res.status(405).json({error:'METHOD_NOT_ALLOWED'});
    if(!enabled())return res.status(503).json({error:'COMPLIANCE_NOT_ENABLED'});
    const bearer=req.headers?.authorization;
    const demo=allowEmulatorTokens===true&&/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST||'')&&/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'');
    const pattern=demo?/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/:/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
    if(typeof bearer!=='string'||!pattern.test(bearer)||bearer.length>16000)return res.status(401).json({error:'AUTH_REQUIRED'});
    const token=bearer.slice(7),body=req.body;
    if(!body||typeof body!=='object'||Array.isArray(body)||JSON.stringify(body).length>16384||typeof body.action!=='string')return res.status(400).json({error:'INVALID_REQUEST'});
    const args={db,auth,bearer:token,serverTimestamp};
    try {
      // Existing support ticket is preserved, and a server-verified consent
      // receipt is collected if user reauthenticates to confirm old request.
      switch(body.action){
      case 'deletion-submit': {
        const data=await submitVerifiedDeletion({...args,consent:body.consent});
        return res.status(200).json(data);
      }
      case 'deletion-status': {
        const uid=await actor(auth,token),requestId='account-deletion-'+uid;
        const [t,c,a]=await Promise.all([db.doc('supportTickets/'+requestId).get(),db.doc('_accountDeletionConsent/'+requestId).get(),db.doc('_accountDeletionApple/'+requestId).get()]);
        if(!t.exists)return res.status(200).json({requestId,status:'none',verifiedConsent:false,appleRevocationAcknowledged:false});
        const d=t.data();if(d.userId!==uid||d.source!=='account-deletion')fail('AUTH_REQUIRED');
        const s=['deleted','supprimé'].includes(d.status)&&!(d.erasureVerified===true&&d.authDeletionVerified===true&&d.completionNoticeVerified===true&&typeof d.completionReceiptId==='string'&&d.completionReceiptId.length>0)?'attention':d.status;
        return res.status(200).json({requestId,status:s,verifiedConsent:c.exists,appleRevocationAcknowledged:a.data()?.state==='acknowledged'});
      }
      case 'apple-revoke': {
        if(!appleEnabled())return res.status(503).json({error:'APPLE_REVOCATION_NOT_ENABLED'});
        const u=await verifyFreshActor(auth,token,Math.floor(Date.now()/1000)),requestId='account-deletion-'+u.uid,ref=db.doc('_accountDeletionApple/'+requestId);
        if(!u.appleLinked||u.provider!=='apple.com')fail('APPLE_REAUTH_REQUIRED');
        const old=await db.runTransaction(async tx=>{
          const [t,c,a]=await Promise.all([tx.get(db.doc('supportTickets/'+requestId)),tx.get(db.doc('_accountDeletionConsent/'+requestId)),tx.get(ref)]);
          if(!t.exists||t.data().userId!==u.uid||!['ouvert','processing','en cours'].includes(t.data().status)||c.data()?.uid!==u.uid||c.data()?.consentVersion!=='account-deletion-consent-v1')fail('EXPLICIT_CONSENT_REQUIRED');
          if(a.exists){if(a.data().state==='acknowledged')return true;fail('OPERATOR_REVIEW_REQUIRED');}
          tx.create(ref,{uid:u.uid,requestId,state:'in-progress',startedAt:serverTimestamp()});return false;
        });
        if(old)return res.status(200).json({requestId,status:'ouvert',appleRevocationAcknowledged:true});
        try{
          const result=await revokeAppleCredential({auth,bearer:token,request:{uid:u.uid,consentVerified:true,identityVerified:true,phase:'apple-revocation-authorized'},code:body.code,config:appleConfig(),...(appleTransport?{transport:appleTransport}:{})});
          if(!result.providerAcknowledged)fail('APPLE_REVOCATION_UNVERIFIED');
          await db.runTransaction(async tx=>{const d=await tx.get(ref);if(d.data()?.state!=='in-progress')fail('OPERATOR_REVIEW_REQUIRED');tx.update(ref,{state:'acknowledged',acknowledgedAt:serverTimestamp()});});
        }catch{
          await ref.update({state:'needs-operator-review',reviewRequiredAt:serverTimestamp()}).catch(()=>{});
          fail('APPLE_REVOCATION_UNVERIFIED');
        }
        return res.status(200).json({requestId,status:'ouvert',appleRevocationAcknowledged:true});
      }
      case 'operator-deletion-queue': {
        await adminActor(db,auth,token);
        const c=await db.collection('_accountDeletionConsent').orderBy('createdAt','asc').limit(100).get();
        const items=[];
        for(const d of c.docs){
          const x=d.data();if(!segment(x.uid))continue;const ticket=await db.doc('supportTickets/'+d.id).get(),a=await db.doc('_accountDeletionApple/'+d.id).get();
          if(ticket.exists)items.push({requestId:d.id,status:ticket.data().status,appleLinked:x.appleLinked===true,appleRevocationAcknowledged:a.data()?.state==='acknowledged',submittedAt:x.createdAt?.toMillis?.()||0});
        }
        return res.status(200).json({items,limited:c.size===100});
      }
      case 'operator-approve-plan': {
        const r=await approveVerifiedPlan({...args,requestId:body.requestId,planHash:body.planHash});
        return res.status(200).json(r);
      }
      case 'operator-review-queue': {
        await adminActor(db,auth,token);
        const s=await db.collection('_publicationReview').where('status','in',['pending','approved','awaiting-private-upload']).limit(100).get();
        return res.status(200).json({items:s.docs.map(d=>({reviewId:d.id,status:d.data().status,title:d.data().title,caption:d.data().caption,category:d.data().category||'performance',resourceType:d.data().resourceType||'video',privatePublicId:d.data().publicId||'',submittedAt:d.data().submittedAt?.toMillis?.()||0})),limited:s.size===100});
      }
      case 'review-stage': {
        const r=await stagePublication({...args,reviewId:body.reviewId,assetId:body.assetId,title:body.title,caption:body.caption});
        return res.status(200).json(r);
      }
      case 'review-decide': {
        const r=await decidePublication({...args,reviewId:body.reviewId,decision:body.decision});
        return res.status(200).json(r);
      }
      case 'review-publish': {
        await adminActor(db,auth,token);
        const r=await publishApproved({db,reviewId:body.reviewId,serverTimestamp});return res.status(200).json(r);
      }
      case 'review-exclude':
        // Do not expose destructive actions until provider freeze/revocation
        // workflow and complete subcollection inventory are validated.
        return res.status(503).json({error:'EXCLUSION_REQUIRES_VERIFIED_OPERATOR'});
      case 'review-status':
      case 'review-decide-content':
      case 'review-publish-content':
      case 'review-sign':
      case 'review-confirm':
      case 'review-text':
        if(!mediaAdapter)return res.status(503).json({error:'PRIVATE_MEDIA_REVIEW_NOT_ENABLED'});
        return res.status(200).json(await mediaAdapter({...args,body}));
      default:return res.status(400).json({error:'INVALID_ACTION'});
      }
    }catch(e){
      const allowed=new Set(['RECENT_AUTH_REQUIRED','VERIFIED_CONTACT_REQUIRED','EXPLICIT_CONSENT_REQUIRED','REQUEST_CONFLICT','OPERATOR_REVIEW_REQUIRED','PLAN_INVALID','SEPARATE_APPROVER_REQUIRED','APPROVAL_REFUSED','AUTH_REQUIRED','ADMIN_REQUIRED','APPLE_REAUTH_REQUIRED','APPLE_REVOCATION_UNVERIFIED','REVIEW_REFUSED','PRIVATE_MEDIA_REVIEW_NOT_ENABLED']);
      const error=allowed.has(e?.message)?e.message:'REQUEST_REFUSED';
      return res.status(error==='AUTH_REQUIRED'||String(e?.code||'').startsWith('auth/')?401:error==='ADMIN_REQUIRED'?403:409).json({error});
    }
  };
}
