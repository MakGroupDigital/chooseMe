import { invoke } from '@tauri-apps/api/core';
import { getFirebaseAuth } from './firebase';
export function isIOSCompliance(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
}
export async function complianceCall<T=Record<string,unknown>>(uid:string,body:Record<string,unknown>,bearer?:string):Promise<T>{
  const user=getFirebaseAuth().currentUser;
  if(!isIOSCompliance()||!user||user.uid!==uid)throw Error('AUTH_REQUIRED');
  const token=bearer||await user.getIdToken(true);
  if(getFirebaseAuth().currentUser!==user)throw Error('SESSION_CHANGED');
  const result=await invoke<T>('compliance_request',{uid,token,body});
  if(getFirebaseAuth().currentUser!==user)throw Error('SESSION_CHANGED');
  return result;
}
