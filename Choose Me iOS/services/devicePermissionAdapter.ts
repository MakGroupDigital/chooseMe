import {invoke} from '@tauri-apps/api/core';
import type {PermissionState,PermissionType,PermissionStatus} from './permissionService';
export const platform='ios' as const;
export const isNativePermissionPlatform=()=>typeof window!=='undefined'&&Boolean((window as any).__TAURI_INTERNALS__);
export async function nativePermissionState(type:PermissionType):Promise<PermissionStatus|undefined>{
 if(!isNativePermissionPlatform())return undefined;
 try{const result=await invoke<Partial<PermissionState>>('plugin:chooseme-permissions|status');return result[type]??'unknown';}catch{return 'unknown';}
}
export async function nativeNoteAttempt(_type:PermissionType):Promise<void>{/* iOS supplies authoritative .notDetermined/.denied. */}
export async function nativeOpenSettings():Promise<boolean>{
 if(!isNativePermissionPlatform())return false;
 try{return (await invoke<{opened:boolean}>('plugin:chooseme-permissions|open_settings')).opened===true;}catch{return false;}
}
