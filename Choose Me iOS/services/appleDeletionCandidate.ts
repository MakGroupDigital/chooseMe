// Candidate integration — apply only after the authenticated deletion route is reviewed.
import { OAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { invoke } from '@tauri-apps/api/core';
import { getFirebaseAuth } from './firebase';
type NativeDeletion = {ok:boolean;idToken?:string;rawNonce?:string;deletionAuthorizationCode?:string};
type Receipt = {requestId:string;status:'ouvert'|'processing';appleRevocationAcknowledged:boolean};
export async function reauthenticateAppleDeletion(uid:string, submit:(bearer:string, code:string, consent:string)=>Promise<Receipt>):Promise<Receipt> {
  const auth=getFirebaseAuth(), user=auth.currentUser;
  if(!user||user.uid!==uid||!user.providerData.some(p=>p.providerId==='apple.com'))throw Error('Apple account required');
  const result=await invoke<NativeDeletion>('plugin:chooseme-auth|apple_deletion');
  if(!result.ok||!result.idToken||!result.rawNonce||!result.deletionAuthorizationCode||auth.currentUser!==user)throw Error('Apple reauthentication unavailable');
  await reauthenticateWithCredential(user,new OAuthProvider('apple.com').credential({idToken:result.idToken,rawNonce:result.rawNonce}));
  if(auth.currentUser!==user||user.uid!==uid)throw Error('Session changed');
  const bearer=await user.getIdToken(true);
  if(auth.currentUser!==user)throw Error('Session changed');
  // JS memory only; never cache/log the Apple code, Firebase bearer or raw nonce.
  // submit must be an exact HTTPS native tunnel to the approved authenticated
  // backend; do not admit arbitrary URLs or spoof Origin.
  const receipt=await submit(bearer,result.deletionAuthorizationCode,'account-deletion-consent-v1');
  if(auth.currentUser!==user||receipt.requestId!=='account-deletion-'+uid||receipt.appleRevocationAcknowledged!==true)throw Error('Revocation confirmation not verified');
  return receipt;
}
