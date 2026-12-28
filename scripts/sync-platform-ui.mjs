// Local, explicit one-way synchronization only. No native builds or networking.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const MANIFEST='scripts/platform-sync.manifest.json';
const IOS='Choose Me iOS';
const DIRS=['components','features','hooks','services','styles','utils'];
const ROOT_FILES=['App.tsx','styles.css','constants.tsx','types.ts','index.tsx'];
const SOURCE=/\.(?:ts|tsx|css)$/;
export const sha256 = bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const HASH=/^[a-f0-9]{64}$/;
function reject(message){throw Error(message);}
function relativeFile(value){
 if(typeof value!=='string'||!value||value.includes('\\')||value.includes('\0')||value.startsWith('/')||value.split('/').some(x=>!x||x==='.'||x==='..')||path.posix.normalize(value)!==value)reject('Chemin relatif refusé: '+JSON.stringify(value));
 return value;
}
function sourcePath(value){
 const p=relativeFile(value);
 if(!ROOT_FILES.includes(p)&&(!DIRS.includes(p.split('/')[0])||!SOURCE.test(p)))reject('Hors des sources autorisées: '+p);
 return p;
}
function beneath(root,absolute){return absolute.startsWith(root+path.sep);}
function safeExisting(root,relative,{directory=false}={}){
 const p=relativeFile(relative);
 let current=root;
 for(const segment of p.split('/')){
  current=path.join(current,segment);
  if(!beneath(root,current))reject('Chemin hors projet: '+p);
  const stat=fs.lstatSync(current);
  if(stat.isSymbolicLink())reject('Lien symbolique interdit: '+p);
 }
 const stat=fs.lstatSync(current);
 if(directory?!stat.isDirectory():!stat.isFile())reject('Type de chemin inattendu: '+p);
 if(fs.realpathSync(current)!==current)reject('Résolution physique inattendue: '+p);
 return current;
}
function bytesAt(root,p){return fs.readFileSync(safeExisting(root,p));}
function sameList(a,b){return Array.isArray(a)&&a.length===b.length&&a.every(x=>b.includes(x))&&new Set(a).size===b.length;}
function validateManifest(value){
 if(value?.version!==1||value.iosRoot!==IOS||!sameList(value.sourceDirectories,DIRS)||!sameList(value.rootFiles,ROOT_FILES))reject('Manifeste ou inventaire non reconnu.');
 const records=new Map();
 for(const [mode,items] of [['shared',value.shared],['overlay',value.overlays],['platformOnly',value.platformOnly]]){
  if(!Array.isArray(items))reject('Section manquante: '+mode);
  for(const item of items){
   const key=sourcePath(item?.path);
   if(records.has(key))reject('Chemin classé plusieurs fois: '+key);
   if(mode==='shared'&&!HASH.test(item.sha256||''))reject('SHA invalide: '+key);
   if(mode!=='shared'&&(typeof item.reason!=='string'||!item.reason.trim()))reject('Justification manquante: '+key);
   if(mode==='platformOnly'&&!['ios','web-android'].includes(item.platform))reject('Plateforme invalide: '+key);
   records.set(key,{...item,mode});
  }
 }
 return records;
}
function inventory(root){
 const found=new Set();
 const walk=(relative)=>{
  const absolute=safeExisting(root,relative,{directory:true});
  for(const entry of fs.readdirSync(absolute,{withFileTypes:true})){
   const nested=relative+'/'+entry.name;
   if(entry.isSymbolicLink())reject('Lien symbolique dans une source: '+nested);
   if(entry.isDirectory())walk(nested);
   else if(entry.isFile()&&SOURCE.test(entry.name)){safeExisting(root,nested);found.add(sourcePath(nested));}
  }
 };
 for(const dir of DIRS)walk(dir);
 for(const file of ROOT_FILES){safeExisting(root,file);found.add(file);}
 return found;
}
function readState(root){
 // Canonical root is accepted only for the project itself; descendants may never be links.
 const canonical=fs.realpathSync(root);
 const ios=safeExisting(canonical,IOS,{directory:true});
 const manifestBytes=bytesAt(canonical,MANIFEST);
 const manifest=JSON.parse(manifestBytes.toString('utf8'));
 const records=validateManifest(manifest), webInventory=inventory(canonical), iosInventory=inventory(ios);
 for(const p of new Set([...webInventory,...iosInventory])){
  if(!records.has(p))reject('Nouveau fichier non classé; revue du manifeste obligatoire: '+p);
 }
 for(const [p,record] of records){
  const web=webInventory.has(p), apple=iosInventory.has(p);
  if(record.mode==='platformOnly'){
   if(record.platform==='ios'?(!apple||web):(!web||apple))reject('Classification plateforme périmée: '+p);
  }else if(!web||!apple)reject('Fichier commun absent; aucune suppression automatique: '+p);
 }
 return {root:canonical,ios,manifest,manifestBytes,records};
}
function current(state,p){
 const web=bytesAt(state.root,p),ios=bytesAt(state.ios,p);
 return {web,ios,webHash:sha256(web),iosHash:sha256(ios)};
}
export function check(root){
 const state=readState(root), drift=[];
 for(const record of state.manifest.shared){
  const {webHash,iosHash}=current(state,record.path);
  if(webHash!==record.sha256||iosHash!==record.sha256)drift.push({path:record.path,baseline:record.sha256,webHash,iosHash,status:iosHash!==record.sha256&&iosHash!==webHash?'collision-ios':webHash===iosHash?'alignés-hors-référence':'synchronisation-requise'});
 }
 return {ok:drift.length===0,counts:{shared:state.manifest.shared.length,overlays:state.manifest.overlays.length,platformOnly:state.manifest.platformOnly.length},drift};
}
function checkPrivateDirectory(directory){
 const canonical=fs.realpathSync(directory);
 const st=fs.lstatSync(directory);
 if(canonical!==directory||st.isSymbolicLink()||!st.isDirectory()||(st.mode&0o077)!==0||typeof process.getuid==='function'&&st.uid!==process.getuid())reject('Dossier sauvegarde doit être privé 0700, sans lien: '+directory);
}
function prepareBackupRoot(root,rootPath){
 if(typeof rootPath!=='string'||!path.isAbsolute(rootPath))reject('Sauvegarde exige chemin absolu.');
 const target=path.resolve(rootPath);
 if(target===root||beneath(root,target))reject('Sauvegarde doit rester hors dépôt.');
 // Create only the requested final directory; its parent must already be canonical.
 const parent=path.dirname(target);
 if(fs.realpathSync(parent)!==parent||fs.lstatSync(parent).isSymbolicLink())reject('Parent sauvegarde non canonique.');
 if(!fs.existsSync(target))fs.mkdirSync(target,{mode:0o700});
 checkPrivateDirectory(target);
 return target;
}
function writeExclusive(file,bytes,mode=0o600){
 const fd=fs.openSync(file,'wx',mode);
 try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function atomicReplace(root,p,bytes,expectedHash){
 const file=safeExisting(root,p);
 if(sha256(fs.readFileSync(file))!==expectedHash)reject('Modification concurrente détectée: '+p);
 const mode=fs.statSync(file).mode&0o777;
 const tmp=path.join(path.dirname(file),'.platform-sync-'+crypto.randomBytes(16).toString('hex'));
 try{
  writeExclusive(tmp,bytes,mode);
  if(safeExisting(root,p)!==file||sha256(fs.readFileSync(file))!==expectedHash)reject('Modification concurrente détectée: '+p);
  fs.renameSync(tmp,file);
 }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function defaultBackupRoot(){
 const home=fs.realpathSync(os.homedir());
 const privateRoot=path.join(home,'.chooseme-private');
 if(!fs.existsSync(privateRoot))fs.mkdirSync(privateRoot,{mode:0o700});
 checkPrivateDirectory(privateRoot);
 return path.join(privateRoot,'platform-sync-backups');
}
export function apply(root,paths,{backupRoot}={}){
 if(!Array.isArray(paths)||!paths.length||new Set(paths).size!==paths.length)reject('Liste --paths explicite, non vide et sans doublons requise.');
 const state=readState(root),plans=[];
 // All selected paths are verified before writes; arbitrary/overlay paths are never eligible.
 for(const p of paths){
  const record=state.records.get(sourcePath(p));
  if(!record||record.mode!=='shared')reject('Hors allowlist partagée: '+p);
  const value=current(state,p);
  if(value.iosHash!==record.sha256&&value.iosHash!==value.webHash)reject('Collision iOS — fusion manuelle, aucune écriture: '+p);
  if(value.webHash===record.sha256&&value.iosHash===record.sha256)continue;
  plans.push({path:p,baseline:record.sha256,...value});
 }
 if(!plans.length)return {ok:true,changed:[],backup:null};
 const backupDir=prepareBackupRoot(state.root,backupRoot||defaultBackupRoot());
 const backup=fs.mkdtempSync(path.join(backupDir,'sync-'));
 checkPrivateDirectory(backup);
 const manifestHash=sha256(state.manifestBytes);
 // Original manifest plus every iOS original; preserve expected hashes for exact manual recovery.
 writeExclusive(path.join(backup,'manifest.before.json'),state.manifestBytes);
 const entries=plans.map((plan,index)=>({path:plan.path,originalFile:'ios-'+index+'.before',oldHash:plan.iosHash,newHash:plan.webHash,baseline:plan.baseline}));
 for(let index=0;index<plans.length;index++)writeExclusive(path.join(backup,entries[index].originalFile),plans[index].ios);
 writeExclusive(path.join(backup,'recovery.json'),JSON.stringify({version:1,manifestBeforeHash:manifestHash,entries},null,2)+'\n');
 try{
  for(const plan of plans){
   if(sha256(bytesAt(state.root,MANIFEST))!==manifestHash||sha256(bytesAt(state.root,plan.path))!==plan.webHash||sha256(bytesAt(state.ios,plan.path))!==plan.iosHash)reject('Modification concurrente: '+plan.path);
   if(plan.webHash!==plan.iosHash)atomicReplace(state.ios,plan.path,plan.web,plan.iosHash);
  }
  for(const plan of plans){
   if(sha256(bytesAt(state.root,plan.path))!==plan.webHash||sha256(bytesAt(state.ios,plan.path))!==plan.webHash)reject('Vérification finale impossible: '+plan.path);
   state.manifest.shared.find(item=>item.path===plan.path).sha256=plan.webHash;
  }
  const nextManifest=Buffer.from(JSON.stringify(state.manifest,null,2)+'\n');
  atomicReplace(state.root,MANIFEST,nextManifest,manifestHash);
  writeExclusive(path.join(backup,'complete.json'),JSON.stringify({manifestAfterHash:sha256(nextManifest),completed:true})+'\n');
  return {ok:true,changed:plans.map(p=>p.path),backup};
 }catch(error){
  // No blind rollback: an external edit may have happened. The journal precedes all writes.
  throw Error('Synchronisation interrompue; ne pas relancer sans revue. Sauvegarde de récupération: '+backup+'. '+error.message);
 }
}
function main(args){
 const root=fileURLToPath(new URL('..',import.meta.url));
 if(args.length===1&&args[0]==='--check'){
  const result=check(root);console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=1;
 }else if(args[0]==='--apply'&&args[1]==='--paths'&&args.length>2&&!args.slice(2).some(x=>x.startsWith('--'))){
  console.log(JSON.stringify(apply(root,args.slice(2)),null,2));
 }else reject('Usage: node scripts/sync-platform-ui.mjs --check | --apply --paths chemin1 [chemin2…]');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=1;}
}
