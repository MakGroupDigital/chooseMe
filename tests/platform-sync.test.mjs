import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { check,apply,sha256 } from '../scripts/sync-platform-ui.mjs';
const dirs=['components','features','hooks','services','styles','utils'];
const roots=['App.tsx','styles.css','constants.tsx','types.ts','index.tsx'];
const text=(p,value)=>fs.writeFileSync(p,value);
const hash=value=>sha256(Buffer.from(value));
function fixture(t){
 const base=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'choose-sync-test-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const root=path.join(base,'repo'), ios=path.join(root,'Choose Me iOS'), backups=path.join(base,'private');
 fs.mkdirSync(root);fs.mkdirSync(ios);fs.mkdirSync(backups,{mode:0o700});
 for(const r of [root,ios]){for(const d of dirs)fs.mkdirSync(path.join(r,d));for(const file of roots)text(path.join(r,file),'base '+file);}
 fs.mkdirSync(path.join(root,'scripts'));
 text(path.join(root,'components/Shared.tsx'),'old');
 text(path.join(ios,'components/Shared.tsx'),'old');
 text(path.join(root,'services/Adapter.ts'),'web overlay');
 text(path.join(ios,'services/Adapter.ts'),'ios overlay');
 text(path.join(root,'services/Android.ts'),'web only');
 text(path.join(ios,'services/Apple.ts'),'ios only');
 const manifest={version:1,iosRoot:'Choose Me iOS',sourceDirectories:dirs,rootFiles:roots,shared:[...roots.map(p=>({path:p,sha256:hash('base '+p)})),{path:'components/Shared.tsx',sha256:hash('old')}],overlays:[{path:'services/Adapter.ts',reason:'platform auth'}],platformOnly:[{path:'services/Android.ts',platform:'web-android',reason:'platform'},{path:'services/Apple.ts',platform:'ios',reason:'platform'}]};
 const mp=path.join(root,'scripts/platform-sync.manifest.json');
 const save=()=>text(mp,JSON.stringify(manifest,null,2)+'\n');save();
 return {base,root,ios,backups,manifest,mp,save,webShared:path.join(root,'components/Shared.tsx'),iosShared:path.join(ios,'components/Shared.tsx'),write:(paths)=>apply(root,paths,{backupRoot:backups})};
}
test('read-only check succeeds; exact categories counted',t=>{
 const f=fixture(t);assert.deepEqual(check(f.root),{ok:true,counts:{shared:6,overlays:1,platformOnly:2},drift:[]});
 assert.equal(fs.readdirSync(f.backups).length,0);
});
test('web drift updates selected shared only, preserves overlay, writes private recovery, idempotent',t=>{
 const f=fixture(t);text(f.webShared,'new');
 const drift=check(f.root);assert.equal(drift.ok,false);assert.equal(drift.drift[0].status,'synchronisation-requise');
 assert.equal(fs.readFileSync(f.iosShared,'utf8'),'old');
 const result=f.write(['components/Shared.tsx']);
 assert.equal(result.ok,true);assert.deepEqual(result.changed,['components/Shared.tsx']);
 assert.equal(fs.readFileSync(f.iosShared,'utf8'),'new');
 assert.equal(fs.readFileSync(path.join(f.ios,'services/Adapter.ts'),'utf8'),'ios overlay');
 assert.equal(fs.statSync(result.backup).mode&0o077,0);
 assert.equal(fs.statSync(path.join(result.backup,'ios-0.before')).mode&0o077,0);
 assert.equal(fs.readFileSync(path.join(result.backup,'ios-0.before'),'utf8'),'old');
 const journal=JSON.parse(fs.readFileSync(path.join(result.backup,'recovery.json'),'utf8'));
 assert.deepEqual(journal.entries.map(x=>[x.path,x.oldHash,x.newHash]),[['components/Shared.tsx',hash('old'),hash('new')]]);
 assert.equal(check(f.root).ok,true);
 assert.equal(f.write(['components/Shared.tsx']).backup,null);
 assert.equal(fs.readdirSync(f.backups).length,1);
});
test('iOS collision never overwritten even if web changed too',t=>{
 const f=fixture(t);text(f.iosShared,'local ios work');text(f.webShared,'new');
 assert.equal(check(f.root).drift[0].status,'collision-ios');
 assert.throws(()=>f.write(['components/Shared.tsx']),/Collision iOS/);
 assert.equal(fs.readFileSync(f.iosShared,'utf8'),'local ios work');
 assert.equal(fs.readdirSync(f.backups).length,0);
});
test('already aligned explicit update advances reference without overwrite',t=>{
 const f=fixture(t);text(f.webShared,'new');text(f.iosShared,'new');
 const old=fs.statSync(f.iosShared).mtimeMs;
 assert.equal(check(f.root).ok,false);
 f.write(['components/Shared.tsx']);assert.equal(check(f.root).ok,true);
 assert.equal(fs.statSync(f.iosShared).mtimeMs,old);
});
test('overlay and platform-only files excluded by allowlist',t=>{
 const f=fixture(t);for(const p of ['services/Adapter.ts','services/Apple.ts','services/Android.ts'])assert.throws(()=>f.write([p]),/Hors allowlist/);
});
test('path traversal, absolute, backslash, nul, empty and duplicate rejected',t=>{
 const f=fixture(t);
 for(const p of ['../other.ts','components/../Shared.tsx','/tmp/test.ts','components\\Shared.tsx','components/\0.ts','components//Shared.tsx',''])assert.throws(()=>f.write([p]));
 assert.throws(()=>f.write([]));assert.throws(()=>f.write(['components/Shared.tsx','components/Shared.tsx']));
});
test('unclassified source prevents check and apply',t=>{
 const f=fixture(t);text(path.join(f.root,'components/Unknown.tsx'),'new');
 assert.throws(()=>check(f.root),/non classé/);assert.throws(()=>f.write(['components/Shared.tsx']),/non classé/);
});
test('missing source is not deleted or recreated automatically',t=>{
 const f=fixture(t);fs.unlinkSync(f.iosShared);
 assert.throws(()=>f.write(['components/Shared.tsx']),/absent/);
 assert.equal(fs.existsSync(f.iosShared),false);
});
test('source file symlink rejected',t=>{
 const f=fixture(t);const outside=path.join(f.base,'outside.tsx');text(outside,'outside');
 fs.unlinkSync(f.iosShared);fs.symlinkSync(outside,f.iosShared);
 assert.throws(()=>f.write(['components/Shared.tsx']),/symbolique/);
 assert.equal(fs.readFileSync(outside,'utf8'),'outside');
});
test('directory symlink rejected',t=>{
 const f=fixture(t);fs.symlinkSync(f.base,path.join(f.root,'components/link'));
 assert.throws(()=>check(f.root),/symbolique/);
});
test('manifest duplicates and malformed hashes rejected',t=>{
 const f=fixture(t);f.manifest.overlays.push({path:'components/Shared.tsx',reason:'dup'});f.save();
 assert.throws(()=>check(f.root),/plusieurs fois/);
 f.manifest.overlays.pop();f.manifest.shared[0].sha256='bad';f.save();
 assert.throws(()=>check(f.root),/SHA invalide/);
});
test('backup cannot be inside repository, public, or symlink',t=>{
 const f=fixture(t);text(f.webShared,'new');
 assert.throws(()=>apply(f.root,['components/Shared.tsx'],{backupRoot:path.join(f.root,'backups')}),/hors dépôt/);
 const publicDir=path.join(f.base,'public');fs.mkdirSync(publicDir,{mode:0o755});
 assert.throws(()=>apply(f.root,['components/Shared.tsx'],{backupRoot:publicDir}),/privé/);
 const symlink=path.join(f.base,'link');fs.symlinkSync(f.backups,symlink);
 assert.throws(()=>apply(f.root,['components/Shared.tsx'],{backupRoot:symlink}),/privé/);
 assert.equal(fs.readFileSync(f.iosShared,'utf8'),'old');
});
test('multiple explicit paths preflight all; a collision prevents partial writes',t=>{
 const f=fixture(t);text(f.webShared,'new');text(path.join(f.ios,'App.tsx'),'local');text(path.join(f.root,'App.tsx'),'new app');
 assert.throws(()=>f.write(['components/Shared.tsx','App.tsx']),/Collision iOS/);
 assert.equal(fs.readFileSync(f.iosShared,'utf8'),'old');
 assert.equal(fs.readdirSync(f.backups).length,0);
});
test('unselected drift remains detected, apply does not silently synchronize everything',t=>{
 const f=fixture(t);text(f.webShared,'new');text(path.join(f.root,'App.tsx'),'new app');
 f.write(['components/Shared.tsx']);const status=check(f.root);
 assert.equal(status.ok,false);assert.deepEqual(status.drift.map(d=>d.path),['App.tsx']);
 assert.equal(fs.readFileSync(path.join(f.ios,'App.tsx'),'utf8'),'base App.tsx');
});
test('source manifest symlink is refused',t=>{
 const f=fixture(t);const outside=path.join(f.base,'manifest.json');fs.renameSync(f.mp,outside);fs.symlinkSync(outside,f.mp);
 assert.throws(()=>check(f.root),/symbolique/);
});
