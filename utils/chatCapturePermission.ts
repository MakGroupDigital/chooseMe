// Read-only preflight. Never requests OS permissions, starts capture, or caches
// a supposed grant. Unknown/prompt/granted proceed to the user's single actual
// getUserMedia call; revoked/denied/restricted stop and offer explicit settings.
export type CapturePermission='camera'|'microphone';
type Hooks={
 inspect:(kind:CapturePermission)=>Promise<string>;
 current:()=>boolean;
 chooseSettings:(blocked:CapturePermission[])=>boolean;
 openSettings:()=>Promise<boolean>;
 settingsUnavailable:()=>void;
};
export async function capturePermissionPrecheck(kinds:CapturePermission[],hooks:Hooks):Promise<boolean>{
 const blocked:CapturePermission[]=[];
 for(const kind of kinds){
   if(!hooks.current())return false;
   let value='unknown';
   try{value=await hooks.inspect(kind);}catch{/* unknown is not a permission grant */}
   if(!hooks.current())return false;
   if(value==='denied'||value==='restricted')blocked.push(kind);
 }
 if(!blocked.length)return hooks.current();
 if(hooks.current()&&hooks.chooseSettings(blocked)&&hooks.current()){
   let opened=false;
   try{opened=await hooks.openSettings();}catch{/* OS/browser does not permit opening */}
   if(!opened&&hooks.current())hooks.settingsUnavailable();
 }
 return false;
}
