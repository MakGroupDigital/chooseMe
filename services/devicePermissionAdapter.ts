import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PermissionState, PermissionType, PermissionStatus } from './permissionService';
interface NativePermissions {status():Promise<Partial<PermissionState>>;noteAttempt(input:{type:string}):Promise<void>;openSettings():Promise<{opened:boolean}>}
const native=registerPlugin<NativePermissions>('ChooseMePermissions');
export const platform='android' as const;
export const isNativePermissionPlatform=()=>Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='android';
export async function nativePermissionState(type:PermissionType):Promise<PermissionStatus|undefined>{
 if(!isNativePermissionPlatform())return undefined;
 try {const status=await native.status();return status[type]??'unknown';}catch{return 'unknown';}
}
export async function nativeNoteAttempt(type:PermissionType):Promise<void>{
 if(!isNativePermissionPlatform()||!['camera','microphone'].includes(type))return;
 try{await native.noteAttempt({type});}catch{}
}
export async function nativeOpenSettings():Promise<boolean>{
 if(!isNativePermissionPlatform())return false;
 try{return (await native.openSettings()).opened===true;}catch{return false;}
}
