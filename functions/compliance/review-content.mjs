// Integrated moderation queue for new iOS submissions. No existing public route modified.
import {createHash,randomUUID} from 'node:crypto';
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const canonical=x=>typeof x==='string'&&(/^(users|user)\/[A-Za-z0-9_-]{1,128}\/(publication|performances)\/[A-Za-z0-9_-]{1,128}$/.test(x)||/^reportage\/[A-Za-z0-9_-]{1,128}$/.test(x));
const refuse=()=>{throw Error('REVIEW_REFUSED');};
const text=(x,max,required=false)=>{if(typeof x!=='string'||x.length>max||required&&!x.trim()||/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(x))refuse();return x.trim();};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function actor(auth,bearer){const t=await auth.verifyIdToken(bearer,true);if(!valid(t.uid))refuse();const u=await auth.getUser(t.uid);if(u.disabled)refuse();return t.uid;}
const admin=p=>p.isAdmin===true||p.role==='admin'||p.type==='admin';
const press=p=>admin(p)||['presse','press'].includes(p.type);
export function cloudConfig(env=process.env){
 if(env.CHOOSEME_PRIVATE_MEDIA_REVIEW_ENABLED!=='1')throw Error('PRIVATE_MEDIA_REVIEW_NOT_ENABLED');
 const url=env.CLOUDINARY_URL?.match(/^cloudinary:\/\/([^:@]+):([^@]+)@([A-Za-z0-9_-]+)$/);
 const cfg=url?{apiKey:url[1],apiSecret:url[2],cloudName:url[3]}:{apiKey:env.CLOUDINARY_API_KEY,apiSecret:env.CLOUDINARY_API_SECRET,cloudName:env.CLOUDINARY_CLOUD_NAME};
 if(!valid(cfg.cloudName)||typeof cfg.apiKey!=='string'||typeof cfg.apiSecret!=='string')throw Error('PRIVATE_MEDIA_REVIEW_NOT_ENABLED');return cfg;
}
async function providerAsset(cfg,type,delivery,publicId,transport){
 const url='https://api.cloudinary.com/v1_1/'+encodeURIComponent(cfg.cloudName)+'/resources/'+type+'/'+delivery+'/'+publicId.split('/').map(encodeURIComponent).join('/');
 const r=await transport(url,{headers:{authorization:'Basic '+Buffer.from(cfg.apiKey+':'+cfg.apiSecret).toString('base64')},redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
 if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))refuse();
 const raw=await r.text();if(raw.length>65536)refuse();const a=JSON.parse(raw);
 if(a.public_id!==publicId||a.type!==delivery||a.resource_type!==type||!valid(a.asset_id)||!Number.isSafeInteger(a.version)||!Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>(type==='video'?250:15)*1024*1024||typeof a.format!=='string'||!/^[a-z0-9]{2,12}$/i.test(a.format))refuse();
 return {assetId:a.asset_id,version:a.version,bytes:a.bytes,format:a.format,secureUrl:a.secure_url};
}
function stableAsset(a){return hash([a.assetId,a.version,a.bytes,a.format]);}
function content(body){
 const category=body.category;if(!['performance','reportage','reportage-edit','avatar','comment','reply'].includes(category))refuse();
 const title=text(body.title||'',150),caption=text(body.caption||'',2000,!['performance','avatar'].includes(category));
 const target=body.target||'',parent=body.parent||'';
 if(['comment','reply','reportage-edit'].includes(category)&&(!canonical(target)||category==='reply'&&!valid(parent)))refuse();
 const kind=['reportage','reportage-edit'].includes(category)?text(body.kind||'article',40):'';
 const topic=['reportage','reportage-edit'].includes(category)?text(body.topic||'Sport',80):'';
 return {category,title,caption,target,parent,kind,topic};
}
async function validateTarget(tx,db,uid,item){
 const p=(await tx.get(db.doc('users/'+uid))).data()||{};
 if(['reportage','reportage-edit'].includes(item.category)&&!press(p))refuse();
 if(item.category==='reportage-edit'){const d=await tx.get(db.doc(item.target));if(!item.target.startsWith('reportage/')||!d.exists||d.data().reporterId!==uid)refuse();}
 if(['comment','reply'].includes(item.category)){
   const target=await tx.get(db.doc(item.target));if(!target.exists||['masqué','hidden','rejected'].includes(target.data().moderationStatus)||target.data().hidden===true)refuse();
   if(item.category==='reply'&&!(await tx.get(db.doc(item.target+'/comments/'+item.parent))).exists)refuse();
 }
 return p;
}
function pathFor(item,id){
 if(item.category==='performance')return 'users/'+item.uid+'/performances/'+id;
 if(item.category==='reportage')return 'reportage/'+id;
 if(item.category==='reportage-edit')return item.target;
 if(item.category==='avatar')return 'users/'+item.uid;
 return item.target+'/comments/'+(item.category==='reply'?item.parent+'/replies/':'')+id;
}
function publicUrl(cfg,type,id,format,version){
 return 'https://res.cloudinary.com/'+cfg.cloudName+'/'+type+'/upload/v'+version+'/'+id+'.'+format;
}
export function mediaReviewAdapter({config=cloudConfig,transport=fetch,increment}={}){
 return async({db,auth,bearer,body,serverTimestamp})=>{
  const uid=await actor(auth,bearer),action=body.action;
  if(action==='review-sign'){
    const item=content(body),type=body.resourceType;if(!['performance','reportage','avatar'].includes(item.category)||!['image','video'].includes(type)||item.category==='performance'&&type!=='video'||item.category==='avatar'&&type!=='image')refuse();
    const cfg=config(),reviewId=randomUUID(),publicId='choose-me/quarantine/'+uid+'/'+reviewId,timestamp=Math.floor(Date.now()/1000);
    await db.runTransaction(async tx=>{await validateTarget(tx,db,uid,item);tx.create(db.doc('_publicationReview/'+reviewId),{...item,uid,resourceType:type,publicId,status:'awaiting-private-upload',submittedAt:serverTimestamp()});});
    const fields={public_id:publicId,timestamp,overwrite:'false',type:'authenticated'};
    const signature=createHash('sha1').update(Object.keys(fields).sort().map(k=>k+'='+fields[k]).join('&')+cfg.apiSecret).digest('hex');
    return {reviewId,cloudName:cfg.cloudName,apiKey:cfg.apiKey,resourceType:type,publicId,timestamp,signature,deliveryType:'authenticated'};
  }
  if(action==='review-confirm'){
    if(!valid(body.reviewId))refuse();const ref=db.doc('_publicationReview/'+body.reviewId),q=await ref.get(),item=q.data()||{};
    if(item.uid!==uid||item.status!=='awaiting-private-upload')refuse();
    const cfg=config(),asset=await providerAsset(cfg,item.resourceType,'authenticated',item.publicId,transport);
    await db.runTransaction(async tx=>{const d=await tx.get(ref);if(d.data()?.uid!==uid||d.data()?.status!=='awaiting-private-upload')refuse();tx.update(ref,{status:'pending',assetId:asset.assetId,assetFingerprint:stableAsset(asset),privateDeliveryVerified:true});});
    return {reviewId:body.reviewId,status:'pending'};
  }
  if(action==='review-text'){
    const item=content(body);if(['performance','avatar'].includes(item.category))refuse();const reviewId=randomUUID();
    await db.runTransaction(async tx=>{await validateTarget(tx,db,uid,item);tx.create(db.doc('_publicationReview/'+reviewId),{...item,uid,resourceType:'none',status:'pending',submittedAt:serverTimestamp()});});
    return {reviewId,status:'pending'};
  }
  if(action==='review-decide-content'){
    if(!valid(body.reviewId)||!['approved','rejected'].includes(body.decision)||body.reviewed!==true)refuse();
    const ref=db.doc('_publicationReview/'+body.reviewId);
    return db.runTransaction(async tx=>{
      const [q,r]=await Promise.all([tx.get(ref),tx.get(db.doc('users/'+uid))]);const item=q.data()||{};
      if(!admin(r.data()||{})||item.uid===uid||item.status!=='pending'||!['performance','reportage','reportage-edit','avatar','comment','reply'].includes(item.category)||item.resourceType!=='none'&&item.privateDeliveryVerified!==true)refuse();
      // Moderator must actually inspect the item independently; for media
      // check exact asset in authenticated Cloudinary Media Library.
      tx.update(ref,{status:body.decision,reviewerUid:uid,reviewedAt:serverTimestamp(),reviewedText:true,reviewedMedia:item.resourceType!=='none'});
      return {reviewId:body.reviewId,status:body.decision};
    });
  }
  if(action==='review-publish-content'){
    if(!valid(body.reviewId))refuse();const role=await db.doc('users/'+uid).get();if(!admin(role.data()||{}))refuse();
    const ref=db.doc('_publicationReview/'+body.reviewId),first=await ref.get(),item=first.data()||{};
    if(item.status!=='approved'||item.reviewerUid===item.uid||!item.reviewedText)refuse();
    let delivery=null;
    if(item.resourceType!=='none'){
      // After approval only, an operator may move the exact asset to its public
      // folder in Cloudinary. Verify same asset ID from provider before exposing
      // metadata; never infer that from input. No destructive provider call here.
      const cfg=config(),folder=item.category==='performance'?'performances':item.category==='avatar'?'profiles':'reportages',publicId='choose-me/'+folder+'/'+item.uid+'/'+body.reviewId;
      const asset=await providerAsset(cfg,item.resourceType,'upload',publicId,transport);
      if(!item.reviewedMedia||asset.assetId!==item.assetId||stableAsset(asset)!==item.assetFingerprint)refuse();
      delivery={publicId,url:publicUrl(cfg,item.resourceType,publicId,asset.format,asset.version),resourceType:item.resourceType};
    }
    return db.runTransaction(async tx=>{
      const current=await tx.get(ref),now=current.data()||{};
      if(now.status!=='approved'||now.uid!==item.uid||now.assetId!==item.assetId||now.caption!==item.caption||now.title!==item.title)refuse();
      const p=await validateTarget(tx,db,item.uid,item),out=db.doc(pathFor(item,body.reviewId)),already=await tx.get(out);if(already.exists&&!['avatar','reportage-edit'].includes(item.category))refuse();
      if(!already.exists&&['avatar','reportage-edit'].includes(item.category))refuse();
      const name=p.displayName||p.name||'Utilisateur',avatar=p.photoUrl||p.avatarUrl||'';
      if(item.category==='avatar'){if(!delivery)refuse();tx.update(out,{avatarUrl:delivery.url,photoUrl:delivery.url});}
      else if(item.category==='reportage-edit'){tx.update(out,{titre:item.title,title:item.title,detail:item.caption,description:item.caption,kind:item.kind,type:item.kind,category:item.topic,updatedAt:serverTimestamp(),moderationStatus:'approved'});}
      else if(item.category==='comment'||item.category==='reply'){
        tx.create(out,{userId:item.uid,userName:name,userAvatar:avatar,text:item.caption,createdAt:serverTimestamp(),...(item.category==='comment'?{likes:0,replyCount:0}:{})});
        tx.update(db.doc(item.target),{comments:increment(1),num_comments:increment(1)});
        if(item.category==='reply')tx.update(db.doc(item.target+'/comments/'+item.parent),{replyCount:increment(1)});
      }else if(item.category==='reportage'){
        const video=delivery?.resourceType==='video'?delivery.url:'',image=delivery?.resourceType==='image'?delivery.url:'';
        tx.create(out,{kind:item.kind,type:item.kind,titre:item.title,title:item.title,detail:item.caption,description:item.caption,category:item.topic,reporteur:name,reporter:name,reporterId:item.uid,authorId:item.uid,authorName:name,authorAvatar:avatar,mediaType:delivery?.resourceType||'none',mediaUrl:delivery?.url||'',video,videoUrl:video,image,imageUrl:image,cloudinaryUrl:delivery?.url||'',cloudinaryPublicId:delivery?.publicId||'',storageProvider:delivery?'cloudinary':'',likes:[],shares:0,comments:0,num_comments:0,status:'publié',moderationStatus:'approved',moderationReviewId:body.reviewId,date:serverTimestamp(),createdAt:serverTimestamp()});
      }else{
        if(!delivery)refuse();
        tx.create(out,{title:item.title,caption:item.caption,userId:item.uid,userName:name,userAvatar:avatar,videoUrl:delivery.url,secure_url:delivery.url,cloudinaryUrl:delivery.url,cloudinaryPublicId:delivery.publicId,storageProvider:'cloudinary',likes:[],comments:0,num_comments:0,shares:0,status:'publié',moderationStatus:'approved',moderationReviewId:body.reviewId,createdAt:serverTimestamp()});
      }
      tx.update(ref,{status:'published',publicPath:out.path,publishedAt:serverTimestamp()});return {reviewId:body.reviewId,status:'published'};
    });
  }
  if(action==='review-status'){
    if(!valid(body.reviewId))refuse();const r=await db.doc('_publicationReview/'+body.reviewId).get();if(!r.exists||r.data().uid!==uid)refuse();return {reviewId:r.id,status:r.data().status};
  }
  refuse();
 };
}
