import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as web from '../services/appSettingsService.ts';
import * as ios from '../Choose Me iOS/services/appSettingsService.ts';
for (const [name, api] of [['web/Android', web], ['iOS', ios]] as const) {
  test(name + ' : stockage UID, session, effets, filtres et panne', () => {
    const storage = new Map<string,string>();
    let fail = false, events = 0;
    const attributes = new Map<string,string>();
    const root = { lang: '', style: { colorScheme: '' }, setAttribute: (key:string,value:string) => attributes.set(key,value) };
    Object.assign(globalThis, {
      localStorage: { getItem: (key:string) => storage.get(key) ?? null, setItem: (key:string,value:string) => { if (fail) throw new Error('quota'); storage.set(key,value); } },
      document: { documentElement: root },
      window: { matchMedia: () => ({matches:true}), dispatchEvent: () => { events++; return true; } }
    });
    storage.set('chooseme_app_settings',JSON.stringify({theme:'light',notificationsLikes:false}));
    api.setSettingsOwner('fake-A'); assert.equal(api.loadAppSettings().notificationsLikes,true,'do not import unscoped legacy preferences');
    const a = {...api.loadAppSettings(), theme:'system' as const, notificationsLikes:false, notificationsComments:false, notificationsFollows:false, autoplayVideos:false, dataSaver:true};
    assert.equal(api.saveAppSettings(a,'fake-A'),true);
    assert.equal(attributes.get('data-theme'),'light'); assert.equal(root.style.colorScheme,'light'); assert.equal(root.lang,'fr'); assert.ok(events>=2);
    for(const type of ['like','comment','reply','follow']) assert.equal(api.notificationEnabled(type,api.loadAppSettings()),false);
    assert.equal(api.notificationEnabled('message',api.loadAppSettings()),true);
    assert.equal(api.loadAppSettings().autoplayVideos,false);
    assert.equal(api.loadAppSettings().dataSaver,true);
    api.setSettingsOwner('fake-B'); assert.equal(api.loadAppSettings().notificationsLikes,true); assert.equal(attributes.get('data-theme'),'dark');
    assert.equal(api.saveAppSettings(a,'fake-A'),false,'reject former session write');
    assert.equal(api.loadAppSettings().autoplayVideos,true);
    api.setSettingsOwner('fake-A'); assert.equal(api.loadAppSettings().theme,'system');
    fail=true; assert.equal(api.saveAppSettings({...a, theme:'dark'},'fake-A'),false); assert.equal(api.loadAppSettings().theme,'system');
    fail=false;
    assert.equal(api.normalizeAppSettings({theme:'garbage',notificationsLikes:'false',language:'en'}).theme,'dark');
    assert.equal(api.normalizeAppSettings({language:'en'}).language,'fr');
    assert.equal(api.normalizeAppSettings({notificationsLikes:'false'}).notificationsLikes,true);
    api.setSettingsOwner(''); assert.equal(api.saveAppSettings(a,''),false); assert.equal(api.loadAppSettings().theme,'dark');
  });
}
for (const [name, api] of [['web/Android', web], ['iOS', ios]] as const) {
  test(name + ' : 5 slots, montage vidéo et lecture manuelle', async () => {
    const slots=[0,1,2,3,4];
    const normal=slots.map(i=>api.feedMediaPolicy(i,2,true,false));
    const economy=slots.map(i=>api.feedMediaPolicy(i,2,true,true));
    assert.equal(normal.filter(x=>x.mount).length,3);
    assert.equal(economy.filter(x=>x.mount).length,1);
    assert.equal(normal.filter(x=>x.autoplay).length,1);
    assert.equal(economy.filter(x=>x.autoplay).length,1);
    assert.equal(economy[2].preload,'metadata');
    assert.equal(slots.map(i=>api.feedMediaPolicy(i,2,false,true)).filter(x=>x.autoplay).length,0);
    assert.equal(api.feedMediaPolicy(2,2,false,true).mount,true);
    let playCalls=0, pauseCalls=0;
    const video={paused:true,play: async()=>{playCalls++;video.paused=false;},pause:()=>{pauseCalls++;video.paused=true;}};
    assert.equal(await api.toggleVisibleVideo(video,1,2),false);
    assert.equal(playCalls,0);
    assert.equal(await api.toggleVisibleVideo(video,2,2),true);
    assert.equal(playCalls,1);
    assert.equal(await api.toggleVisibleVideo(video,2,2),false);
    assert.equal(pauseCalls,1);
    assert.equal(await api.toggleVisibleVideo({paused:true,play:async()=>{throw Error('denied');},pause:()=>{}},2,2),false);
  });
}
