import { complianceCall,isIOSCompliance } from './complianceService';
import { getFirebaseAuth } from './firebase';
type Category='performance'|'reportage'|'reportage-edit'|'avatar'|'comment'|'reply';
type ReviewInput={category:Category;title?:string;caption?:string;kind?:string;topic?:string;target?:string;parent?:string};
type Receipt={reviewId:string;status:'pending'};
type Signature={reviewId:string;cloudName:string;apiKey:string;resourceType:'image'|'video';publicId:string;timestamp:number;signature:string;deliveryType:'authenticated'};
const segment=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
function receipt(value:Receipt){if(!segment(value?.reviewId)||value.status!=='pending')throw Error('Enregistrement de revue non confirmé.');return value.reviewId;}
export async function submitModerationReview(uid:string,input:ReviewInput,file?:Blob):Promise<string>{
  const user=getFirebaseAuth().currentUser;
  if(!isIOSCompliance()||!user||user.uid!==uid)throw Error('Session invalide.');
  if(!file)return receipt(await complianceCall<Receipt>(uid,{action:'review-text',...input}));
  const mime=file.type.toLowerCase().split(';')[0];
  const type=mime.startsWith('video/')?'video':mime.startsWith('image/')?'image':'';
  if(!type||file.size<1||file.size>(type==='video'?90:15)*1024*1024)throw Error('Média non pris en charge ou trop volumineux (vidéo 90 Mo, photo 15 Mo).');
  const sig=await complianceCall<Signature>(uid,{action:'review-sign',...input,resourceType:type});
  if(!segment(sig.reviewId)||!segment(sig.cloudName)||typeof sig.apiKey!=='string'||!/^\d{5,40}$/.test(sig.apiKey)||!/^([a-f0-9]{40}|[a-f0-9]{64})$/i.test(sig.signature)||sig.resourceType!==type||sig.deliveryType!=='authenticated'||sig.publicId!=='choose-me/quarantine/'+uid+'/'+sig.reviewId||!Number.isSafeInteger(sig.timestamp)||Math.abs(sig.timestamp-Date.now()/1000)>600||getFirebaseAuth().currentUser!==user)throw Error('Signature revue invalide.');
  const form=new FormData();
  const ext:Record<string,string>={'video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm','video/x-m4v':'m4v','image/jpeg':'jpg','image/png':'png','image/heic':'heic','image/heif':'heif','image/webp':'webp'};
  const suffix=ext[mime];if(!suffix)throw Error('Format média non pris en charge.');
  form.append('file',file,'quarantine.'+suffix);
  form.append('api_key',sig.apiKey);form.append('public_id',sig.publicId);form.append('timestamp',String(sig.timestamp));form.append('signature',sig.signature);form.append('overwrite','false');form.append('type','authenticated');
  const response=await fetch('https://api.cloudinary.com/v1_1/'+sig.cloudName+'/'+type+'/upload',{method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(180000)});
  if(!response.ok||getFirebaseAuth().currentUser!==user)throw Error('Le dépôt privé a échoué.');
  const result=await response.json();
  if(result.public_id!==sig.publicId||result.type!=='authenticated'||result.resource_type!==type)throw Error('Dépôt privé non confirmé.');
  return receipt(await complianceCall<Receipt>(uid,{action:'review-confirm',reviewId:sig.reviewId}));
}
export type ReviewQueueItem={reviewId:string;status:string;title:string;caption:string;category:string;resourceType:string;privatePublicId:string;submittedAt:number};
export async function reviewQueue(uid:string):Promise<{items:ReviewQueueItem[];limited:boolean}>{return complianceCall(uid,{action:'operator-review-queue'});}
export async function decideReviewItem(uid:string,reviewId:string,decision:'approved'|'rejected'){return complianceCall(uid,{action:'review-decide-content',reviewId,decision,reviewed:true});}
export async function publishReviewItem(uid:string,reviewId:string){return complianceCall(uid,{action:'review-publish-content',reviewId});}
export type DeletionQueueItem={requestId:string;status:string;appleLinked:boolean;appleRevocationAcknowledged:boolean;submittedAt:number}
export async function deletionQueue(uid:string):Promise<{items:DeletionQueueItem[];limited:boolean}>{return complianceCall(uid,{action:'operator-deletion-queue'});}

export async function approveDeletionPlan(uid:string,requestId:string,planHash:string){return complianceCall(uid,{action:'operator-approve-plan',requestId,planHash});}
