// Server-only candidate. No production endpoint, no provider upload/delete calls.
// Private server collections are denied by the existing catch-all Firestore rules.
const idOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hashOk=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
async function actor(auth,bearer){
  const claims=await auth.verifyIdToken(bearer,true);
  if(!idOk(claims?.uid))throw Error('AUTH_REQUIRED');
  const user=await auth.getUser(claims.uid);if(user.disabled)throw Error('AUTH_REQUIRED');
  return claims.uid;
}
const publicPath=(uid,id)=>'users/'+uid+'/performances/'+id;
const reject=()=>{throw Error('REVIEW_REFUSED');};
function titleText(value,max){if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value))reject();return value.trim();}
export async function stagePublication({db,auth,bearer,reviewId,assetId,title='',caption='',serverTimestamp}){
  const uid=await actor(auth,bearer);if(!idOk(reviewId)||!idOk(assetId))reject();
  const subject=titleText(title,150),body=titleText(caption,2000);
  return db.runTransaction(async tx=>{
    const aRef=db.doc('_reviewMediaAssets/'+assetId),qRef=db.doc('_publicationReview/'+reviewId);
    const [a,q]=await Promise.all([tx.get(aRef),tx.get(qRef)]),asset=a.data()||{};
    // Proof from privileged provider verifier must attest immutable private
    // asset binding; neither public ID nor mutable client metadata suffices.
    if(!a.exists||asset.ownerUid!==uid||asset.deliveryMode!=='authenticated'||asset.privateDeliveryVerified!==true||asset.resourceType!=='video'||!hashOk(asset.contentHash)||asset.boundReviewId!==reviewId||q.exists)reject();
    tx.create(qRef,{uid,assetId,contentHash:asset.contentHash,title:subject,caption:body,status:'pending',submittedAt:serverTimestamp()});
    return {reviewId,status:'pending'};
  });
}
export async function decidePublication({db,auth,bearer,reviewId,decision,serverTimestamp}){
  const reviewer=await actor(auth,bearer);
  if(!idOk(reviewId)||!['approved','rejected'].includes(decision))reject();
  return db.runTransaction(async tx=>{
    const qRef=db.doc('_publicationReview/'+reviewId);
    const [q,r,assessment]=await Promise.all([tx.get(qRef),tx.get(db.doc('users/'+reviewer)),tx.get(db.doc('_publicationAssessments/'+reviewId))]);
    const item=q.data()||{},role=r.data()||{},scan=assessment.data()||{};
    if(!(role.role==='admin'||role.isAdmin===true||role.type==='admin')||!idOk(item.uid)||item.uid===reviewer||item.status!=='pending')reject();
    // Pass requires independent server-generated evidence covering exactly the
    // caption/title and immutable media hash. Automated scan alone is not a pass.
    if(decision==='approved'&&(!assessment.exists||scan.reviewId!==reviewId||scan.assetId!==item.assetId||scan.contentHash!==item.contentHash||scan.title!==item.title||scan.caption!==item.caption||scan.mediaReviewed!==true||scan.textReviewed!==true||scan.policyClear!==true||scan.reviewerUid!==reviewer))reject();
    tx.update(qRef,{status:decision,reviewerUid:reviewer,reviewedAt:serverTimestamp()});
    return {reviewId,status:decision};
  });
}
function confirmedDelivery(proof,item,reviewId){
  if(proof.reviewId!==reviewId||proof.assetId!==item.assetId||proof.ownerUid!==item.uid||proof.contentHash!==item.contentHash||proof.deliveryVerified!==true||proof.resourceType!=='video'||!idOk(proof.cloudName)||typeof proof.publicId!=='string'||!proof.publicId.startsWith('choose-me/performances/'+item.uid+'/'))return false;
  try{
    const u=new URL(proof.secureUrl), parts=u.pathname.split('/').filter(Boolean);
    if(u.origin!=='https://res.cloudinary.com'||u.username||u.password||u.search||u.hash||parts[0]!==proof.cloudName||parts[1]!=='video'||parts[2]!=='upload')return false;
    const rest=parts.slice(3);if(/^v[0-9]+$/.test(rest[0]||''))rest.shift();
    const last=rest.pop()||'';if(!/\.(mp4|mov|m4v|webm)$/i.test(last))return false;rest.push(last.replace(/\.[^.]+$/,''));
    return rest.join('/')===proof.publicId;
  }catch{return false;}
}
/** Called by privileged worker after provider delivery proof, never direct UI. */
export async function publishApproved({db,reviewId,serverTimestamp}){
  if(!idOk(reviewId))reject();
  return db.runTransaction(async tx=>{
    const qRef=db.doc('_publicationReview/'+reviewId);
    const [q,d]=await Promise.all([tx.get(qRef),tx.get(db.doc('_publicationDelivery/'+reviewId))]);
    const item=q.data()||{},delivery=d.data()||{};
    if(item.status!=='approved'||!idOk(item.uid)||!idOk(item.reviewerUid)||!confirmedDelivery(delivery,item,reviewId))reject();
    const pRef=db.doc(publicPath(item.uid,reviewId));
    const [existing,profile]=await Promise.all([tx.get(pRef),tx.get(db.doc('users/'+item.uid))]);
    if(existing.exists||!profile.exists)reject();
    const p=profile.data()||{};
    tx.create(pRef,{userId:item.uid,title:item.title,caption:item.caption,videoUrl:delivery.secureUrl,secure_url:delivery.secureUrl,cloudinaryUrl:delivery.secureUrl,cloudinaryPublicId:delivery.publicId,storageProvider:'cloudinary',likes:[],comments:0,num_comments:0,shares:0,userName:typeof p.name==='string'?p.name:'',status:'publié',moderationStatus:'approved',moderationReviewId:reviewId,createdAt:serverTimestamp()});
    tx.update(qRef,{status:'published',publishedAt:serverTimestamp()});
    return {reviewId,status:'published'};
  });
}
/** Remove metadata from canonical public feed only after independently verified
 * provider revocation. The original review record remains audit restricted.
 * This is a candidate source only: no Cloudinary destructive operation occurs.
 */
export async function excludeReviewedPublication({db,reviewId,serverTimestamp}){
  if(!idOk(reviewId))reject();
  return db.runTransaction(async tx=>{
    const qRef=db.doc('_publicationReview/'+reviewId);
    const [q,receipt]=await Promise.all([tx.get(qRef),tx.get(db.doc('_publicationRevocations/'+reviewId))]);
    const item=q.data()||{},proof=receipt.data()||{};
    if(item.status!=='published'||!idOk(item.uid)||proof.reviewId!==reviewId||proof.ownerUid!==item.uid||proof.contentHash!==item.contentHash||proof.deliveryDisabledVerified!==true||proof.publicUrlInaccessibleVerified!==true||!idOk(proof.receiptId))reject();
    const ref=db.doc(publicPath(item.uid,reviewId));const original=await tx.get(ref);
    if(!original.exists||original.data().userId!==item.uid||original.data().moderationReviewId!==reviewId||original.data().cloudinaryPublicId!==proof.publicId)reject();
    // Actual deletion is only evaluated against synthetic fixtures in tests.
    tx.delete(ref);
    tx.update(qRef,{status:'excluded',revocationReceiptId:proof.receiptId,excludedAt:serverTimestamp()});
    return {reviewId,status:'excluded'};
  });
}
