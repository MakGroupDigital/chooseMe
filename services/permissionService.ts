/** OS/origin permission authority. Durable history is informational only:
 * it never authorizes camera, microphone, files, notifications or location.
 * Feature requests permit an actual OS-mediated attempt, not a claimed grant.
 */
import {isNativePermissionPlatform,nativePermissionState,nativeOpenSettings,nativeNoteAttempt,platform} from './devicePermissionAdapter';
export type PermissionType='camera'|'microphone'|'storage'|'location'|'notifications';
export type PermissionStatus='granted'|'denied'|'restricted'|'prompt'|'unknown'|'limited'|'unsupported'|'picker';
export type PermissionState=Record<PermissionType,PermissionStatus>;
export interface PermissionRequest {
 type:PermissionType;title:string;description:string;icon:string;allowLabel:string;denyLabel:string;
 onAllow:()=>Promise<void>;onDeny:()=>void;
}
export const PERMISSIONS_CHANGED='chooseme:permissions-state';
const TYPES:PermissionType[]=['camera','microphone','storage','location','notifications'];
const VALID=new Set<PermissionStatus>(['granted','denied','restricted','prompt','unknown','limited','unsupported','picker']);
const blank=():PermissionState=>({camera:'unknown',microphone:'unknown',storage:'picker',location:'unsupported',notifications:'unknown'});
const DEVICE_HISTORY='chooseme_permission_observations_v2';
const allowedCapture=(s:PermissionStatus)=>s==='granted'||s==='prompt'||s==='unknown';
const refusal=(error:unknown)=>['NotAllowedError','PermissionDeniedError','SecurityError'].includes(String((error as {name?:unknown})?.name||''));
const titles:Record<PermissionType,string>={camera:'Caméra',microphone:'Microphone',storage:'Photos et vidéos',location:'Localisation',notifications:'Notifications'};
export class PermissionService {
 private states=blank();
 private callbacks=new Map<PermissionType,(granted:boolean)=>void>();
 private observations:Partial<Record<PermissionType,{status:PermissionStatus;checkedAt:number}>>={};
 private blockedDialog=false;
 private inFlight=new Map<PermissionType,Promise<PermissionStatus>>();
 private settingsRequests=new Map<PermissionType,Promise<boolean>>();
 constructor(){
  // v1 could contain fabricated grants; never restore it as authority.
  try {
   const raw=JSON.parse(localStorage.getItem(DEVICE_HISTORY)||'{}');
   for(const type of TYPES){const x=raw[type];if(x&&VALID.has(x.status)&&Number.isFinite(x.checkedAt))this.observations[type]={status:x.status,checkedAt:x.checkedAt};}
  }catch{}
 }
 private publish(type:PermissionType,status:PermissionStatus){
  this.states[type]=status;
  if(status!=='unknown'){
   this.observations[type]={status,checkedAt:Date.now()};
   try{localStorage.setItem(DEVICE_HISTORY,JSON.stringify(this.observations));}catch{}
  }
  this.callbacks.get(type)?.(status==='granted');
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED,{detail:{...this.states}}));
  return status;
 }
 private async read(type: PermissionType):Promise<PermissionStatus>{
  if(type==='location')return 'unsupported'; // no implemented location feature/OS permission
  if(type==='storage'){
   // A file picker always scopes access to the files chosen by the user.
   // On iOS preserve actual limited/full photo status when visible.
   const native=await nativePermissionState(type);
   return native==='limited'||native==='granted'?native:'picker';
  }
  if(type==='notifications'){
   if(isNativePermissionPlatform())return 'unsupported'; // in-app notifications work; native push isn't implemented
   if(typeof Notification==='undefined')return 'unsupported';
   return Notification.permission==='granted'?'granted':Notification.permission==='denied'?'denied':'prompt';
  }
  // A native bridge is authoritative even if the WebView reports a stale
  // Permissions API value. Missing/old bridge => unknown, never manufacture grant.
  const native=await nativePermissionState(type);
  if(native!==undefined)return VALID.has(native)?native:'unknown';
  if(typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia)return 'unsupported';
  try{
   const value=await navigator.permissions?.query({name:type as PermissionName});
   return value&&['granted','denied','prompt'].includes(value.state)?value.state:'unknown';
  }catch{return 'unknown';}
 }
 async inspectPermission(type:PermissionType):Promise<PermissionStatus>{
  if(!TYPES.includes(type))return 'unsupported';
  const active=this.inFlight.get(type);if(active)return active;
  const request=this.read(type).catch(()=>'unknown' as PermissionStatus).then(s=>this.publish(type,s));
  this.inFlight.set(type,request);
  try{return await request;}finally{if(this.inFlight.get(type)===request)this.inFlight.delete(type);}
 }
 /** iOS has a second WebKit origin-level media permission. An OS
  * grant alone cannot authorize automatic capture if WebKit status is unknown.
  */
 async canAutomaticallyPreview(type:'camera'|'microphone'):Promise<boolean>{
  if(await this.inspectPermission(type)!=='granted')return false;
  if(isNativePermissionPlatform()&&String(platform)==='ios'){
   try{return (await navigator.permissions?.query({name:type as PermissionName}))?.state==='granted';}catch{return false;}
  }
  return true;
 }
 async refreshPermissions():Promise<PermissionState>{
  await Promise.all(TYPES.map(type=>this.inspectPermission(type)));return this.getAllPermissions();
 }
 getPermissionState(type:PermissionType):PermissionStatus{return this.states[type];}
 getAllPermissions():PermissionState{return {...this.states};}
 /** Device permissions survive account change/logout; no account data stored. */
 resetPermissions():void{void this.refreshPermissions();}
 onPermissionChange(type:PermissionType,callback:(granted:boolean)=>void):void{this.callbacks.set(type,callback);}
 async openSystemSettings():Promise<boolean>{return nativeOpenSettings();}
 dismissBlocked():void{this.blockedDialog=false;if(typeof window!=='undefined')window.dispatchEvent(new Event('permissionDismiss'));}
 /** Explicit blocked-feature assistance; never invoked on startup, never OS request. */
 showBlocked(type:PermissionType):void{
  if(this.blockedDialog||typeof window==='undefined')return;
  this.blockedDialog=true;
  const native=isNativePermissionPlatform(),close=()=>{this.blockedDialog=false;};
  const detail:PermissionRequest={
   type,title:titles[type]+' indisponible',icon:type==='camera'?'📹':type==='microphone'?'🎤':'⚙️',
   description:native?'L’autorisation est contrôlée par votre appareil. Si vous souhaitez l’accorder de nouveau, ouvrez les réglages de ChooseMe. Aucun accès n’est activé automatiquement.':'Vérifiez les permissions de ce site dans les réglages du navigateur ou de votre appareil. Vous pouvez continuer sans cet accès.',
   allowLabel:native?'Ouvrir les réglages':'Compris',denyLabel:'Plus tard',
   onAllow:async()=>{try{if(native&&!await this.openSystemSettings())throw Error('Réglages indisponibles');}finally{close();}void this.refreshPermissions();},
   onDeny:close
  };
  window.dispatchEvent(new CustomEvent('permissionRequest',{detail}));
 }
 /** Feature entry only. The actual getUserMedia call is the one OS-mediated
  * request. Returning true here does NOT claim the permission is granted.
  */
 private async canAttemptCapture(type:'camera'|'microphone'):Promise<boolean>{
  const state=await this.inspectPermission(type);
  if(allowedCapture(state))return true;
  if(state==='denied'||state==='restricted')this.showBlocked(type);
  return false;
 }
 requestCamera():Promise<boolean>{return this.canAttemptCapture('camera');}
 requestMicrophone():Promise<boolean>{return this.canAttemptCapture('microphone');}
 async requestStorage():Promise<boolean>{await this.inspectPermission('storage');return false;} // picker, not a global storage grant
 async requestLocation():Promise<boolean>{await this.inspectPermission('location');return false;}
 async requestNotifications():Promise<boolean>{
  const state=await this.inspectPermission('notifications');
  if(state==='granted')return true;
  if(state==='denied'){this.showBlocked('notifications');return false;}
  if(state!=='prompt'||typeof Notification==='undefined')return false;
  try{const permission=await Notification.requestPermission();return this.publish('notifications',permission==='default'?'prompt':permission)==='granted';}
  catch{await this.inspectPermission('notifications');return false;}
 }
 /** Settings-only action: explicitly ask OS permission exactly once, no fake grant.
  * Never call this before actual feature capture.
  */
 async requestFromSettings(type:PermissionType):Promise<boolean>{
  if(type==='notifications')return this.requestNotifications();
  if(type==='storage')return this.requestStorage();
  if(type==='location')return this.requestLocation();
  const current=this.settingsRequests.get(type);if(current)return current;
  const perform=async()=>{
   const state=await this.inspectPermission(type);
   if(state==='granted')return true;
   if(state==='denied'||state==='restricted'){this.showBlocked(type);return false;}
   if(!allowedCapture(state)||typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia)return false;
   let stream:MediaStream|undefined;
   try{
    stream=await navigator.mediaDevices.getUserMedia(type==='camera'?{video:true}:{audio:true});
    // A real successful capture was observed; never persist it as a future authorization.
    await nativeNoteAttempt(type);await this.inspectPermission(type);return true;
   }catch(error){await this.noteCaptureFailure([type],error);return false;}
   finally{stream?.getTracks().forEach(track=>track.stop());}
  };
  const request=perform();this.settingsRequests.set(type,request);
  try{return await request;}finally{if(this.settingsRequests.get(type)===request)this.settingsRequests.delete(type);}
 }
 async noteCaptureFailure(types:PermissionType[],error:unknown):Promise<void>{
  for(const type of types.filter(t=>t==='camera'||t==='microphone')){
   // Only actual denied capture is a native advisory marker. Other failures
   // (busy hardware, unsupported constraints) do not masquerade as denial.
   if(refusal(error))await nativeNoteAttempt(type);
   await this.inspectPermission(type);
  }
 }
}
export const permissionService=new PermissionService();
